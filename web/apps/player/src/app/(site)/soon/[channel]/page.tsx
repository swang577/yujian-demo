import Link from 'next/link';
import { notFound, redirect } from 'next/navigation';
import { loadCapabilities } from '@/lib/data';
import { moduleOn } from '@/modules/register';
import { getI18n } from '@/lib/i18n/server';
import type { DictKey } from '@/lib/i18n';

/** Demo views that have a real screen now: old links land there. */
const BUILT: Record<string, string> = {
  court: '/court',
  orders: '/orders',
  class: '/services',
  services: '/services',
  mall: '/mall',
  community: '/community',
  notifications: '/notifications',
  advisor: '/advisor',
  gear: '/me#locker',
  guide: '/sports/fencing',
};

/** Every demo view that has no screen here yet. */
const CHANNELS = [
  'mall', 'services', 'events', 'community', 'orders', 'notifications', 'gear', 'class', 'court', 'meet',
  'string', 'racket', 'shuttle', 'check', 'equipment', 'guide', 'trade', 'photo', 'custom', 'stores', 'support', 'advisor',
] as const;

export async function generateMetadata({ params }: { params: Promise<{ channel: string }> }) {
  const { channel } = await params;
  if (!(CHANNELS as readonly string[]).includes(channel)) return {};
  const { t } = await getI18n();
  return { title: t('soon.title', { name: t(`channel.${channel}` as DictKey) }) };
}

export default async function SoonPage({ params }: { params: Promise<{ channel: string }> }) {
  const { channel } = await params;
  // Built since this list was written: old links land on the real screen.
  if (Object.hasOwn(BUILT, channel)) redirect(BUILT[channel]);
  // games exist only while the backend has the module (W1)
  if ((channel === 'meet' || channel === 'events') && moduleOn(await loadCapabilities(), 'events')) redirect(`/${channel}`);
  if (!(CHANNELS as readonly string[]).includes(channel)) notFound();
  const { t } = await getI18n();
  const name = t(`channel.${channel}` as DictKey);
  return (
    <div className="wrap">
      <div className="wiz soon-page">
        <span className="tag">{t('landing.soon')}</span>
        <h1>{t('soon.title', { name })}</h1>
        <p className="lead">{t(`soon.${channel}.body` as DictKey)}</p>
        <p className="tip">{t('soon.body')}</p>
        <Link href="/" className="btn o">
          {t('soon.back')}
        </Link>
      </div>
    </div>
  );
}
