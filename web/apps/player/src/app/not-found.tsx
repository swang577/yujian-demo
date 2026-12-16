import Link from 'next/link';
import { getI18n } from '@/lib/i18n/server';

export default async function RootNotFound() {
  const { t } = await getI18n();
  return (
    <main className="wrap page-narrow page-end" id="main">
      <p className="eyebrow">404</p>
      <h1 className="h1">{t('common.notFound')}</h1>
      <p className="lede">{t('common.notFound.hint')}</p>
      <Link href="/" className="btn">
        {t('common.home')}
      </Link>
    </main>
  );
}
