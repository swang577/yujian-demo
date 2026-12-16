import { LoadFailed, openModulePage } from '@/components/page-gate';
import { pick } from '@/lib/labels';
import { readLocations } from '@/modules/scheduling/lib/server';
import { StringingView } from '@/modules/stringing/components/stringing-view';

export const dynamic = 'force-dynamic';

export default async function StringingPage() {
  const page = await openModulePage('stringing');
  if (!page.venue) return page.blocked;
  const { locale, venue } = page;
  const L = pick(locale);
  const locations = (await readLocations(venue)).data?.locations ?? [];
  if (locations.length === 0) return <LoadFailed locale={locale} status={0} />;

  return (
    <>
      <div className="pagehead">
        <div>
          <h1>{L('穿线', 'Stringing')}</h1>
          <p>{L('收拍、穿线、凭取拍码交还。', 'Receive, string, and hand back against the pickup code.')}</p>
        </div>
      </div>
      {['owner', 'manager', 'front_desk'].includes(venue.role) ? (
        <StringingView locale={locale} role={venue.role} locations={locations.map((l) => ({ id: l.id, name: l.name }))} initialId={venue.locationId} />
      ) : (
        <LoadFailed locale={locale} status={403} />
      )}
    </>
  );
}
