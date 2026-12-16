'use client';

import { brand, BrandMark } from '@aiyundong/config/brand';
import { CSRF_HEADER } from '@aiyundong/api-client';
import { LanguageToggle, LoginForm, type Locale } from '@aiyundong/ui';
import { Button, Typography } from 'antd';
import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { LOCALE_COOKIE } from '@/lib/cookies';

export function LoginScreen({
  locale,
  csrfToken,
  secureCookies,
  demoAccounts = [],
}: {
  locale: Locale;
  csrfToken: string;
  secureCookies: boolean;
  demoAccounts?: { id: string; zh: string; en: string; zhNote: string; enNote: string }[];
}) {
  const router = useRouter();
  const [busy, setBusy] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);

  async function demoSignIn(id: string) {
    if (busy) return;
    setBusy(id);
    setFailed(false);
    const res = await fetch('/api/demo-login', {
      method: 'POST',
      headers: { 'content-type': 'application/json', [CSRF_HEADER]: csrfToken },
      body: JSON.stringify({ id }),
    }).catch(() => null);
    if (res?.ok) {
      router.push('/');
      router.refresh();
      return;
    }
    setBusy(null);
    setFailed(true);
  }

  function toggleLocale() {
    const next = locale === 'zh-CN' ? 'en' : 'zh-CN';
    const secure = secureCookies ? '; Secure' : '';
    document.cookie = `${LOCALE_COOKIE}=${next}; Path=/; Max-Age=31536000; SameSite=Lax${secure}`;
    router.refresh();
  }

  const en = locale === 'en';
  return (
    <main className="login">
      <section className="login-art" aria-hidden>
        <div className="login-court">
          <i />
          <i />
          <i />
        </div>
        <div className="login-brand">
          <b><BrandMark size={48} inverse /> {en ? brand.en : brand.zh}</b>
          <p>{en ? 'Run your courts, desk and classes from one place.' : '场地、前台、课程，一个后台管好。'}</p>
        </div>
      </section>
      <section className="login-panel">
        <div className="login-card">
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 6 }}>
            <Typography.Title level={3} style={{ margin: 0 }}>
              {en ? 'Merchant sign in' : '商户登录'}
            </Typography.Title>
            <LanguageToggle locale={locale} onToggle={toggleLocale} />
          </div>
          <p style={{ margin: '0 0 22px', color: 'var(--ink-soft)', fontSize: 14 }}>
            {en ? 'We will text a code to your mobile number.' : '输入手机号，我们会发送验证码。'}
          </p>
          <LoginForm
            locale={locale}
            csrfToken={csrfToken}
            csrfHeader={CSRF_HEADER}
            requestCodeUrl="/api/auth/request-code"
            onSuccess={() => {
              router.push('/');
              router.refresh();
            }}
          />
          {demoAccounts.length ? (
            <div className="demo-login" role="group" aria-label={en ? 'Demo sign-in' : '演示登录'}>
              <Typography.Title level={5} style={{ margin: '0 0 4px' }}>
                {en ? 'Demo sign-in, no text message' : '演示登录，无需验证码'}
              </Typography.Title>
              <p style={{ margin: '0 0 10px', color: 'var(--ink-soft)', fontSize: 13 }}>
                {en ? 'Sample accounts on this test copy only.' : '仅限本测试版的示例账号。'}
              </p>
              {demoAccounts.map((a) => (
                <Button key={a.id} block loading={busy === a.id} disabled={busy !== null && busy !== a.id} onClick={() => void demoSignIn(a.id)} style={{ height: 'auto', textAlign: 'left', padding: '8px 12px', marginBottom: 8, whiteSpace: 'normal' }}>
                  <b>{en ? a.en : a.zh}</b>
                  <br />
                  <span style={{ fontSize: 12, color: 'var(--ink-soft)' }}>{en ? a.enNote : a.zhNote}</span>
                </Button>
              ))}
              {failed ? (
                <p role="alert" style={{ color: '#b3261e', margin: 0 }}>
                  {en ? 'Could not sign in. Check that the demo services are running.' : '登录失败。请确认演示服务已启动。'}
                </p>
              ) : null}
            </div>
          ) : null}
        </div>
      </section>
    </main>
  );
}
