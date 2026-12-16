import { pick } from '@/lib/labels';
import { readLocale } from '@/lib/locale';
import { AccountView } from '@/modules/account/components/account-view';

export default async function AccountPage() {
  const locale = await readLocale();
  return (
    <>
      <div className="pagehead"><div><h1>{pick(locale)('账号', 'Account')}</h1></div></div>
      <AccountView locale={locale} />
    </>
  );
}
