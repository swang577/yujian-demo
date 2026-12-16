import Link from 'next/link';
import { ServerError } from '@/components/server-error';
import { EmptyState } from '@/components/ui';
import { requireSession } from '@/lib/guard';
import { loadSessions } from '@/lib/data';
import { getI18n, pageTitle } from '@/lib/i18n/server';
import { SessionList } from '@/modules/identity/components/session-list';

export const generateMetadata = pageTitle('sessions.title');

export default async function SessionsPage() {
  const { t } = await getI18n();
  const sessions = await loadSessions();
  requireSession(sessions, '/me/sessions');
  return (
    <div className="wrap page-narrow page-end">
      <Link href="/me" className="backlink">{t('me.title')}</Link>
      <header className="pagehead"><h1 className="h1">{t('sessions.title')}</h1></header>
      {sessions.ok ? (
        sessions.data.length > 0 ? <SessionList sessions={sessions.data} /> : <EmptyState title={t('sessions.empty')} />
      ) : (
        <ServerError error={sessions.error} />
      )}
    </div>
  );
}
