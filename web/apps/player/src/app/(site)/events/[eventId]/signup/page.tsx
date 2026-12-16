import Link from 'next/link';
import { redirect } from 'next/navigation';
import { ServerError } from '@/components/server-error';
import { loadHouseholds, loadMe } from '@/lib/data';
import { getI18n, pageTitle } from '@/lib/i18n/server';
import { SignupFlow } from '@/modules/events/components/signup-flow';
import { loadEligibility, loadGame, requireEvents } from '@/modules/events/lib/data';
import { stateOf } from '@/modules/events/lib/tournaments';

type Props = { params: Promise<{ eventId: string }> };

export const generateMetadata = pageTitle('ev.signup');

export default async function SignupPage({ params }: Props) {
  await requireEvents();
  const { eventId } = await params;
  const [result, me, { t }] = await Promise.all([loadGame(eventId), loadMe(), getI18n()]);
  if (!me.ok) redirect(`/login?next=${encodeURIComponent(`/events/${eventId}/signup`)}`);
  if (result.ok && result.data.kind === 'game') redirect(`/meet/${eventId}`);
  const open = result.ok && result.data.status === 'published' && result.data.signupState === 'open';
  const [eligibility, households] = open ? await Promise.all([loadEligibility(eventId), loadHouseholds()]) : [null, null];
  const failed = !result.ok ? result : eligibility && !eligibility.ok ? eligibility : households && !households.ok ? households : null;

  return (
    <div className="wrap page-end page-narrow cl-head">
      <div className="crumb">
        <Link href="/events">{t('ev.title')}</Link> / <Link href={`/events/${eventId}`}>{result.ok ? result.data.title : t('ev.backToEvent')}</Link> / {t('ev.signup')}
      </div>
      <div className="sh">
        <div>
          <h2 role="heading" aria-level={1}>
            {t('ev.signup')}
          </h2>
          <p>{result.ok ? result.data.title : ''}</p>
        </div>
      </div>
      {failed && !failed.ok ? <ServerError error={failed.error} /> : null}
      {result.ok && !open ? (
        <div className="sec">
          <p>{t(stateOf(result.data).key)}</p>
          <Link className="btn o" href={`/events/${eventId}`}>
            {t('ev.backToEvent')}
          </Link>
        </div>
      ) : null}
      {result.ok && eligibility?.ok && households?.ok ? (
        <SignupFlow
          eventId={eventId}
          rated={result.data.rated ?? false}
          refundCutoffHours={result.data.refundCutoffHours}
          divisions={result.data.divisions}
          eligibility={eligibility.data}
          members={households.data.flatMap((h) => h.members)}
        />
      ) : null}
    </div>
  );
}
