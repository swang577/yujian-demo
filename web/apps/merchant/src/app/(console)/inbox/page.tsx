import { pick } from '@/lib/labels';
import { readLocale } from '@/lib/locale';
import { InboxView } from '@/modules/inbox/components/inbox-view';

export default async function InboxPage() {
  const locale = await readLocale();
  return (
    <>
      <div className="pagehead"><div><h1>{pick(locale)('消息', 'Inbox')}</h1></div></div>
      <InboxView locale={locale} />
    </>
  );
}
