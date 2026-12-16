import Link from 'next/link';
import { CommInbox } from '@/components/comm-inbox';
import { ServerError } from '@/components/server-error';
import { requireSession } from '@/lib/guard';
import { getI18n, pageTitle } from '@/lib/i18n/server';
import { serverGet } from '@/lib/server-fetch';
import { isFeed, type InboxPage, type Preference } from '@/lib/comm-types';
import { loadViewer } from '@/lib/svc-data';
import { listUnder } from '@/lib/svc-types';

export const generateMetadata = pageTitle('comm.msg.title');

export default async function NotificationsPage() {
  const { t } = await getI18n();
  const viewer = await loadViewer('/notifications');
  const crumb = (
    <div className="crumb">
      <Link href="/">{t('tab.home')}</Link> / <Link href="/me">{t('tab.me')}</Link> / {t('comm.msg.title')}
    </div>
  );
  if (!viewer.signedIn) {
    return (
      <div className="wrap">
        {crumb}
        <section className="sec" style={{ textAlign: 'center' }}>
          <h1 style={{ fontSize: 17 }}>{t('comm.msg.loginTitle')}</h1>
          <Link href="/login?next=%2Fnotifications" className="btn sm">{t('comm.msg.login')}</Link>
        </section>
      </div>
    );
  }
  const [inbox, prefs] = await Promise.all([
    serverGet('notifications/inbox?limit=30', isFeed),
    serverGet('notifications/preferences', listUnder<'categories', Preference>('categories')),
  ]);
  requireSession(inbox, '/notifications');
  return (
    <div className="wrap page-end">
      {crumb}
      {inbox.ok ? (
        <CommInbox first={inbox.data as unknown as InboxPage} preferences={prefs.ok ? prefs.data.categories : null} />
      ) : (
        <ServerError error={inbox.error} />
      )}
    </div>
  );
}
