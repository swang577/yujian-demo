import { cookiesAreSecure, demoAccountsFor } from '@aiyundong/api-client/server';
import { headers } from 'next/headers';
import { CSRF_REQUEST_HEADER } from '@/lib/cookies';
import { readLocale } from '@/lib/locale';
import { LoginScreen } from './login-screen';

export default async function LoginPage() {
  const headerStore = await headers();
  const locale = await readLocale();
  return (
    <LoginScreen
      locale={locale}
      csrfToken={headerStore.get(CSRF_REQUEST_HEADER) ?? ''}
      secureCookies={cookiesAreSecure()}
      demoAccounts={demoAccountsFor('merchant').map(({ phone: _phone, app: _app, ...rest }) => rest)}
    />
  );
}
