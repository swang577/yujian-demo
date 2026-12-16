import { ActionForm } from '@/components/action-form';
import { NoAccess, PageHead } from '@/components/page-parts';
import { VenueAccounts } from '@/components/venue-accounts';
import { openSection } from '@/lib/section-gate';

export const dynamic = 'force-dynamic';

export default async function VenuesPage() {
  const { locale, en, title, roles, allowed } = await openSection('venues');
  if (!allowed) return <NoAccess title={title} locale={locale} />;
  return (
    <>
      <PageHead title={title} sub={en ? 'Set up a venue and its accounts on its behalf' : '代场馆开通账号与资料'} />
      <section className="sec" aria-labelledby="new-h">
        <div className="sh">
          <h2 id="new-h">{en ? 'New venue' : '新建场馆'}</h2>
        </div>
        <p className="notice notice-info">
          {en
            ? 'The result shows the tenant ID: keep it for adding staff and coaches below. A draft venue still has to submit and pass onboarding before it can take coaches.'
            : '创建结果会显示商户编号（tenantId），添加员工和教练时使用。草稿场馆需完成入驻审核后才能添加教练。'}
        </p>
        <ActionForm id="venueCreate" locale={locale} context={{ superAdmin: String(roles.includes('super_admin')) }} />
      </section>
      <section className="sec" aria-labelledby="acc-h">
        <div className="sh">
          <h2 id="acc-h">{en ? 'Accounts for an existing venue' : '为已有场馆添加账号'}</h2>
          <a href="/merchants?status=verified">{en ? 'Or open it from merchants' : '也可从商户详情页操作'}</a>
        </div>
        <VenueAccounts locale={locale} roles={roles} />
      </section>
    </>
  );
}
