import Link from 'next/link';
import { demoAccountsFor } from '@aiyundong/api-client/server';
import { DemoLogin } from '@/modules/identity/components/demo-login';
import { LoginForm } from '@/modules/identity/components/login-form';
import { getI18n, pageTitle } from '@/lib/i18n/server';
import { safeNext } from '@/lib/safe-next';

export const generateMetadata = pageTitle('login.submit');

export default async function LoginPage({ searchParams }: { searchParams: Promise<{ next?: string }> }) {
  const { t } = await getI18n();
  const { next } = await searchParams;
  const demo = demoAccountsFor('player').map(({ phone: _phone, app: _app, ...rest }) => rest);
  return (
    <div className="wrap">
      <section className="wiz login-wiz" aria-labelledby="login-h">
        <h1 id="login-h">{t('login.title')}</h1>
        <p className="lead">{t('login.sub')}</p>
        <div className="sec">
          <LoginForm next={safeNext(next)} />
        </div>
        {demo.length ? <DemoLogin accounts={demo} next={safeNext(next)} /> : null}
        <Link href="/">{t('login.back')}</Link>
      </section>
    </div>
  );
}
