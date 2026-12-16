import Link from 'next/link';
import { ServerError } from '@/components/server-error';
import { Banner } from '@/components/ui';
import { requireSession } from '@/lib/guard';
import { loadConsentStatus, loadCurrentDocuments } from '@/lib/data';
import { getI18n, pageTitle } from '@/lib/i18n/server';
import type { DictKey } from '@/lib/i18n';
import { ConsentToggleList } from '@/modules/consent/components/consent-toggle-list';

export const generateMetadata = pageTitle('privacy.title');

export default async function PrivacyPage() {
  const { t } = await getI18n();
  const [status, docs] = await Promise.all([loadConsentStatus(), loadCurrentDocuments()]);
  requireSession(status, '/me/privacy');
  const docName = (id: string) => (['user_agreement', 'privacy_policy', 'children_privacy'].includes(id) ? t(`legal.doc.${id}` as DictKey) : id);
  return (
    <div className="wrap page-narrow page-end">
      <Link href="/me" className="backlink">{t('me.title')}</Link>
      <header className="pagehead">
        <h1 className="h1">{t('privacy.title')}</h1>
        <p className="lede">{t('privacy.sub')}</p>
      </header>
      {status.ok ? (
        <>
          <section id="required" className="block" aria-labelledby="req-h">
            <h2 id="req-h" className="sectionhead">{t('privacy.required')}</h2>
            {status.data.requiredPending.length === 0 ? (
              <p className="row-meta">{t('privacy.required.none')}</p>
            ) : (
              <ul className="rows">
                {status.data.requiredPending.map((d) => (
                  <li key={`${d.documentId}@${d.version}`} className="row">
                    <Link className="row-main rowlink" href={`/legal/${d.documentId}/${d.version}`}>
                      <span className="row-title">{docName(d.documentId)}</span>
                      <span className="row-meta">{t('legal.version', { v: d.version })}</span>
                    </Link>
                  </li>
                ))}
              </ul>
            )}
          </section>
          <section className="block" aria-labelledby="sens-h">
            <h2 id="sens-h" className="sectionhead">{t('privacy.title')}</h2>
            <ConsentToggleList pending={status.data.sensitivePending} />
          </section>
        </>
      ) : (
        <ServerError error={status.error} />
      )}
      <section className="block" aria-labelledby="docs-h">
        <h2 id="docs-h" className="sectionhead">{t('privacy.docs')}</h2>
        {docs.ok && docs.data.length > 0 ? (
          <ul className="rows">
            {docs.data.map((d) => (
              <li key={`${d.documentId}@${d.version}`} className="row">
                <Link className="row-main rowlink" href={`/legal/${d.documentId}/${d.version}`}>
                  <span className="row-title">{docName(d.documentId)}</span>
                  <span className="row-meta">{t('legal.version', { v: d.version })}</span>
                </Link>
              </li>
            ))}
          </ul>
        ) : (
          <Banner tone="info">{t('privacy.docsNone')}</Banner>
        )}
      </section>
    </div>
  );
}
