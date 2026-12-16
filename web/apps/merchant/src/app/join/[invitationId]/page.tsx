import { cookies } from 'next/headers';
import { ACCESS_COOKIE } from '@/lib/cookies';
import { readLocale } from '@/lib/locale';
import { UUID_RE } from '@/lib/tenant';
import { JoinAccept } from '@/modules/tenancy/components/join-accept';
import { tt } from '@/modules/tenancy/messages';

export const dynamic = 'force-dynamic';

/** Public prefix in the middleware: signed-out visitors see "sign in first", signed-in users can accept. */
export default async function JoinPage({ params }: { params: Promise<{ invitationId: string }> }) {
  const { invitationId } = await params;
  const locale = await readLocale();
  const t = tt(locale);
  const signedIn = Boolean((await cookies()).get(ACCESS_COOKIE)?.value);
  const valid = UUID_RE.test(invitationId);
  return (
    <div className="joinwrap">
      <main className="joincard">
        <h1>{t.joinTitle}</h1>
        {!valid ? (
          <div className="notice notice-err" role="alert">{t.joinBadLink}</div>
        ) : signedIn ? (
          <>
            <p>{t.joinBody}</p>
            <JoinAccept locale={locale} invitationId={invitationId.toLowerCase()} />
          </>
        ) : (
          <>
            <p>{t.joinSignedOut}</p>
            <a className="btn btn-primary" href="/login">{t.joinSignIn}</a>
          </>
        )}
      </main>
    </div>
  );
}
