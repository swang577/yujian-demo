import { ActionForm } from '@/components/action-form';
import { NoAccess, PageHead } from '@/components/page-parts';
import { UserSearch } from '@/components/user-search';
import { canDo } from '@/lib/roles';
import { openSection } from '@/lib/section-gate';

export const dynamic = 'force-dynamic';

export default async function UsersPage() {
  const { locale, en, title, allowed, roles } = await openSection('users');
  if (!allowed) return <NoAccess title={title} locale={locale} />;
  return (
    <>
      <PageHead title={title} sub={en ? 'Phone numbers stay masked until you give a reason' : '手机号默认隐藏，查看需填写事由'} />
      <UserSearch locale={locale} canReveal={canDo(roles, 'revealPhone')} />
      {canDo(roles, 'assignRole') ? (
        <section className="sec" aria-labelledby="role-h">
          <div className="sh">
            <h2 id="role-h">{en ? 'Grant a platform role' : '授予平台角色'}</h2>
          </div>
          <ActionForm id="assignRole" locale={locale} />
        </section>
      ) : null}
    </>
  );
}
