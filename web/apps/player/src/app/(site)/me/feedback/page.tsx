import Link from 'next/link';
import { getI18n, pageTitle } from '@/lib/i18n/server';
import { FeedbackForm } from '@/modules/feedback/components/feedback-form';
import '@/components/svc.css';
import '@/modules/booking/components/booking.css';

export const generateMetadata = pageTitle('store.fb.title');

export default async function FeedbackPage() {
  const { t } = await getI18n();
  return (
    <div className="wrap" style={{ paddingBottom: 56 }}>
      <div className="crumb">
        <Link href="/">{t('tab.home')}</Link> / <Link href="/me">{t('tab.me')}</Link> / {t('store.fb.title')}
      </div>
      <h1 className="booking-h">{t('store.fb.title')}</h1>
      <p className="booking-note">{t('store.fb.sub')}</p>
      <div className="sec">
        <FeedbackForm />
      </div>
    </div>
  );
}
