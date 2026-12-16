import type { Locale } from '@aiyundong/ui';
import { ActionForm } from './action-form';

/** Staff and coach accounts created for a venue; `tenantId` is asked for when not given. */
export function VenueAccounts({ locale, roles, tenantId }: { locale: Locale; roles: readonly string[]; tenantId?: string }) {
  const en = locale === 'en';
  const context = { superAdmin: String(roles.includes('super_admin')), ...(tenantId ? { tenantId } : {}) };
  return (
    <>
      <details className="op">
        <summary>{en ? 'Add a staff account' : '添加员工账号'}</summary>
        <ActionForm id="venueStaff" locale={locale} context={context} />
      </details>
      <details className="op">
        <summary>{en ? 'Add a coach' : '添加教练'}</summary>
        <ActionForm id="venueCoach" locale={locale} context={context} />
      </details>
    </>
  );
}
