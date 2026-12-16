import { LoadFailed, openModulePage } from '@/components/page-gate';
import { readResult } from '@/lib/backend';
import { ClubView } from '@/modules/clubs/components/club-view';
import type { MyClub } from '@/modules/clubs/lib/types';

export const dynamic = 'force-dynamic';

export default async function ClubProfilePage() {
  const page = await openModulePage('clubs');
  if (!page.venue) return page.blocked;
  const { locale, venue } = page;
  const mine = await readResult<MyClub>('/v1/clubs/me', venue);
  if (!mine.data) return <LoadFailed locale={locale} status={mine.status} />;
  return (
    <ClubView
      locale={locale}
      // cosmetic: the backend refuses other roles
      canEdit={venue.role === 'owner' || venue.role === 'manager'}
      data={mine.data}
      fallbackName={venue.tenantName}
    />
  );
}
