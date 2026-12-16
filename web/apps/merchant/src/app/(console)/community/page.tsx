import { LoadFailed, openModulePage } from '@/components/page-gate';
import { getCapabilities } from '@/lib/capabilities';
import { readResult } from '@/lib/backend';
import { pick } from '@/lib/labels';
import { CommunityView } from '@/modules/community/components/community-view';
import type { Post } from '@/modules/community/lib/api';

export const dynamic = 'force-dynamic';

export default async function CommunityPage() {
  const page = await openModulePage('community');
  if (!page.venue) return page.blocked;
  const { locale, venue } = page;
  const L = pick(locale);
  const [feed, caps] = await Promise.all([readResult<{ items: Post[] }>('/v1/community/feed?limit=50', venue), getCapabilities()]);
  if (!feed.data) return <LoadFailed locale={locale} status={feed.status} />;

  return (
    <>
      <div className="pagehead">
        <div>
          <h1>{L('社区', 'Community')}</h1>
          <p>{L('球友的最新帖子，可回复或举报。', 'Latest posts from players. Reply or report.')}</p>
        </div>
      </div>
      <p className="notice notice-info">{L('审核、删帖和置顶由平台审核员处理，商户账号没有这些权限。发现问题请用“举报”。', 'Moderation, removal and pinning belong to platform moderators; merchant accounts cannot do them. Use Report.')}</p>
      <CommunityView locale={locale} posts={feed.data.items} sports={caps.ok ? caps.capabilities.sports.filter((x) => x.open).map((x) => x.id) : []} />
    </>
  );
}
