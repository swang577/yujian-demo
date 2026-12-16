import { loadTenants } from '@/lib/backend';
import { pick } from '@/lib/labels';
import { readLocale } from '@/lib/locale';
import { LoadFailed } from '@/components/page-gate';
import { BusinessView } from '@/modules/business/components/business-view';

export const dynamic = 'force-dynamic';

export default async function BusinessPage() {
  const locale = await readLocale();
  const loaded = await loadTenants();
  if (!loaded.ok) return <LoadFailed locale={locale} status={loaded.reason === 'no_session' ? 401 : 0} />;
  return (
    <>
      <div className="pagehead"><div><h1>{pick(locale)('商户资料', 'Business')}</h1></div></div>
      <BusinessView locale={locale} tenants={loaded.tenants} />
    </>
  );
}
