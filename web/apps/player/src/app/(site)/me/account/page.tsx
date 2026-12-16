import Link from 'next/link';
import { ServerError } from '@/components/server-error';
import { DeletionPanel, ExportPanel } from '@/components/p4-account';
import { requireSession } from '@/lib/guard';
import { loadCapabilities, loadMe } from '@/lib/data';
import { getI18n, pageTitle } from '@/lib/i18n/server';
import { moduleOn } from '@/modules/register';

export const generateMetadata = pageTitle('p4.account');

export default async function AccountPage() {
  const { t } = await getI18n();
  const me = await loadMe();
  requireSession(me, '/me/account');
  if (!me.ok) return <div className="wrap"><ServerError error={me.error} /></div>;
  const caps = await loadCapabilities();
  return (
    <div className="wrap page-narrow page-end">
      <Link href="/me" className="backlink">{t('me.title')}</Link>
      <header className="pagehead">
        <h1 className="h1">{t('p4.account')}</h1>
        <p className="lede num">{me.data.phoneMasked}</p>
      </header>
      {moduleOn(caps, 'consent') ? <ExportPanel /> : null}
      <DeletionPanel phoneMasked={me.data.phoneMasked} scheduledAt={me.data.deletionScheduledAt ?? null} />
    </div>
  );
}
