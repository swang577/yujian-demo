import Link from 'next/link';
import { getI18n } from '@/lib/i18n/server';
import { IconLock } from './icons';

/** Shown for 403 / ownership failures. Carries no data about the thing that was refused. */
export async function NoAccess() {
  const { t } = await getI18n();
  return (
    <div className="page page-narrow">
      <div className="noaccess" role="alert">
        <IconLock size={32} />
        <h1 className="h1">{t('family.noAccess')}</h1>
        <p className="lede">{t('family.noAccess.hint')}</p>
        <Link href="/family" className="btn btn-primary">
          {t('member.back')}
        </Link>
      </div>
    </div>
  );
}
