import { SvcLocker } from './svc-locker';
import { ServerError } from './server-error';
import { getI18n } from '@/lib/i18n/server';
import { serverGet } from '@/lib/server-fetch';
import { listUnder, type LockerItem } from '@/lib/svc-types';

/** "我的" gear locker for the selected member. */
export async function SvcLockerSection({ memberId }: { memberId: string }) {
  const { t } = await getI18n();
  const read = await serverGet(`gear-locker/members/${memberId}/items`, listUnder<'items', LockerItem>('items'));
  if (read.ok) return <SvcLocker key={memberId} memberId={memberId} items={read.data.items} />;
  return (
    <section className="sec" id="locker">
      <h2>{t('svc.locker.title')}</h2>
      {read.status === 403 ? <p className="meta">{t('svc.locker.guardianOnly')}</p> : <ServerError error={read.error} />}
    </section>
  );
}
