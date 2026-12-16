import { LoadFailed, openModulePage } from '@/components/page-gate';
import { readJson, readResult } from '@/lib/backend';
import { getCapabilities } from '@/lib/capabilities';
import { pick } from '@/lib/labels';
import { PackagesView } from '@/modules/packages/components/packages-view';
import type { PackageProduct } from '@/modules/packages/lib/api';

export const dynamic = 'force-dynamic';

export default async function PackagesPage() {
  const page = await openModulePage('packages');
  if (!page.venue) return page.blocked;
  const { locale, venue } = page;
  const L = pick(locale);
  const [products, templates, caps] = await Promise.all([
    readResult<{ products: PackageProduct[] }>(`/v1/packages/tenants/${venue.tenantId}/products`, venue),
    readJson<{ templates: Array<{ id: string; name: string; status: string }> }>(`/v1/classes/tenants/${venue.tenantId}/templates`, venue),
    getCapabilities(),
  ]);
  if (!products.data) return <LoadFailed locale={locale} status={products.status} />;

  return (
    <>
      <div className="pagehead">
        <div>
          <h1>{L('课包', 'Packages')}</h1>
          <p>{L('预付课时，上课签到时扣次。', 'Prepaid sessions, deducted at check-in.')}</p>
        </div>
      </div>
      <PackagesView
        locale={locale}
        role={venue.role}
        products={products.data.products}
        templates={(templates?.templates ?? []).filter((t) => t.status === 'active').map((t) => ({ id: t.id, name: t.name }))}
        sports={caps.ok ? caps.capabilities.sports.filter((s) => s.open).map((s) => s.id) : ['badminton']}
      />
    </>
  );
}
