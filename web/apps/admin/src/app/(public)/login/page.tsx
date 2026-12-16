import { demoLoginEnabled } from '@aiyundong/api-client/server';
import { cookiesAreSecure } from '@/lib/cookie-util';
import { readLocale } from '@/lib/locale';
import { safeNext } from '@/lib/safe-next';
import { LoginScreen } from './login-screen';

export default async function LoginPage({
  searchParams,
}: {
  searchParams: Promise<{ next?: string | string[]; reason?: string | string[] }>;
}) {
  const params = await searchParams;
  const rawNext = Array.isArray(params.next) ? params.next[0] : params.next;
  const rawReason = Array.isArray(params.reason) ? params.reason[0] : params.reason;
  const reason = rawReason === 'expired' || rawReason === 'session' ? rawReason : null;
  return (
    <LoginScreen
      locale={await readLocale()}
      next={safeNext(rawNext)}
      reason={reason}
      secureCookies={cookiesAreSecure()}
      demo={demoLoginEnabled()}
    />
  );
}
