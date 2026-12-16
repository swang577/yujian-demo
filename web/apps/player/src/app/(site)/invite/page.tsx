import Link from 'next/link';
import { loadHouseholds, loadMe } from '@/lib/data';
import { getI18n, pageTitle } from '@/lib/i18n/server';
import { InviteView } from '@/modules/events/components/invite-view';
import { requireEvents } from '@/modules/events/lib/data';

export const generateMetadata = pageTitle('ev.invite.title');

/** The code is in the URL fragment, which the server never receives: everything happens in the browser. */
export default async function InvitePage() {
  await requireEvents();
  const [{ t }, me] = await Promise.all([getI18n(), loadMe()]);
  const households = me.ok ? await loadHouseholds() : null;
  return (
    <div className="wrap page-end page-narrow cl-head">
      <div className="crumb">
        <Link href="/events">{t('ev.title')}</Link> / {t('ev.invite.title')}
      </div>
      <div className="sh">
        <div>
          <h2 role="heading" aria-level={1}>
            {t('ev.invite.title')}
          </h2>
        </div>
      </div>
      <InviteView signedIn={me.ok} members={households?.ok ? households.data.flatMap((h) => h.members) : []} />
    </div>
  );
}
