'use client';

import { useState } from 'react';
import { useI18n } from '@/components/i18n-provider';
import { routePost } from '@/lib/client-api';
import { safeNext } from '@/lib/safe-next';

export type DemoChoice = { id: string; zh: string; en: string; zhNote: string; enNote: string };

/** Local demo only: the page renders this when DEMO_LOGIN=1. One tap signs in a fixed sample account. */
export function DemoLogin({ accounts, next }: { accounts: DemoChoice[]; next?: string }) {
  const { locale } = useI18n();
  const en = locale === 'en';
  const [busy, setBusy] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);

  async function go(id: string) {
    if (busy) return;
    setBusy(id);
    setFailed(false);
    const r = await routePost('/api/demo-login', { id });
    if (r.ok) {
      window.location.assign(safeNext(next));
      return;
    }
    setBusy(null);
    setFailed(true);
  }

  return (
    <div className="demo-login" role="group" aria-label={en ? 'Demo sign-in' : '演示登录'}>
      <h2>{en ? 'Demo sign-in, no text message' : '演示登录，无需验证码'}</h2>
      <p>{en ? 'Sample accounts on this test copy only. Tap one to sign in.' : '仅限本测试版的示例账号，点一下即可登录。'}</p>
      <ul>
        {accounts.map((a) => (
          <li key={a.id}>
            <button type="button" className="btn btn-secondary" disabled={busy !== null} onClick={() => void go(a.id)}>
              <b>{en ? a.en : a.zh}</b>
              <span>{en ? a.enNote : a.zhNote}</span>
            </button>
          </li>
        ))}
      </ul>
      {failed ? (
        <p role="alert" className="demo-login-err">
          {en ? 'Could not sign in. Check that the demo services are running, then try again.' : '登录失败。请确认演示服务已启动后重试。'}
        </p>
      ) : null}
    </div>
  );
}
