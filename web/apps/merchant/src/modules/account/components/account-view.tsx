'use client';

import { useState } from 'react';
import { ConfirmDialog } from '@/components/confirm-dialog';
import { LoadState } from '@/components/load-state';
import { bff } from '@/lib/bff-client';
import type { Locale } from '@/lib/i18n';
import { pick } from '@/lib/labels';
import { formatInstant } from '@/lib/shanghai';
import { useAction } from '@/lib/use-action';
import { useLoad } from '@/lib/use-load';

type Me = { id: string; phoneMasked: string | null; realNameStatus: string; roles: string[] };
type Session = { id: string; label: string; platform: string; lastSeenAt: string; current: boolean };

export const accountApi = {
  me: () => bff<Me>('GET', 'auth/me'),
  sessions: () => bff<{ sessions: Session[] }>('GET', 'auth/sessions'),
  revoke: (id: string, key: string) => bff<void>('DELETE', `auth/sessions/${id}`, { idempotencyKey: key }),
};

export function AccountView({ locale, api = accountApi }: { locale: Locale; api?: typeof accountApi }) {
  const L = pick(locale);
  const me = useLoad('me', api.me);
  const sessions = useLoad('sessions', api.sessions);
  const [target, setTarget] = useState<Session | null>(null);
  const act = useAction();

  async function revoke() {
    if (!target) return;
    const res = await act.run(target.id, (key) => api.revoke(target.id, key));
    if (res) {
      setTarget(null);
      sessions.reload();
    }
  }

  return (
    <>
      <section className="panel">
        <h2>{L('登录账号', 'Signed-in account')}</h2>
        <LoadState locale={locale} loading={me.loading} error={me.error} onRetry={me.reload} has={!!me.data} />
        {me.data ? (
          <dl className="kv">
            <dt>{L('手机号', 'Mobile')}</dt>
            <dd className="num">{me.data.phoneMasked ?? '—'}</dd>
            <dt>{L('实名状态', 'Verification')}</dt>
            <dd>{me.data.realNameStatus === 'phone_verified' ? L('手机号已验证', 'Phone verified') : me.data.realNameStatus}</dd>
          </dl>
        ) : null}
        <p className="help-text">{L('注销账号、数据导出请在用户端“我的”里办理。', 'Account deletion and data export are handled in the player app.')}</p>
      </section>
      <section className="panel">
        <h2>{L('登录设备', 'Signed-in devices')}</h2>
        <LoadState locale={locale} loading={sessions.loading} error={sessions.error} onRetry={sessions.reload} has={!!sessions.data} />
        {sessions.data ? (
          <ul className="lines">
            {sessions.data.sessions.map((s) => (
              <li key={s.id} className="pkg">
                <span>
                  {s.platform === 'web_merchant' ? L('商户后台（网页）', 'Merchant web') : s.platform}
                  {s.current ? <span className="chip chip-ok tag">{L('本机', 'This device')}</span> : null}
                  <small className="help">{L('最近使用', 'Last used')} {formatInstant(s.lastSeenAt, locale)}</small>
                </span>
                {s.current ? null : (
                  <button type="button" className="btn btn-sm" aria-label={`${L('下线', 'Sign out')} ${s.platform} ${formatInstant(s.lastSeenAt, locale)}`} onClick={() => { act.clear(); setTarget(s); }}>
                    {L('下线', 'Sign out')}
                  </button>
                )}
              </li>
            ))}
          </ul>
        ) : null}
      </section>
      <ConfirmDialog locale={locale} open={target !== null} danger title={L('让这台设备下线？', 'Sign this device out?')} confirmLabel={L('确认下线', 'Sign it out')} busy={act.busy} error={act.error} onConfirm={() => void revoke()} onClose={() => setTarget(null)}>
        <p>{L('该设备需要重新用短信验证码登录。', 'That device will need a new SMS code to sign in.')}</p>
      </ConfirmDialog>
    </>
  );
}
