import type { Locale } from '@aiyundong/ui';
import { JoinPaste } from '@/modules/tenancy/components/join-paste';

export function NoVenue({ locale, reason }: { locale: Locale; reason: 'no_session' | 'no_venue' | 'unavailable' }) {
  const en = locale === 'en';
  const copy = {
    no_venue: {
      t: en ? 'No venue on this account yet' : '这个账号还没有开通场馆',
      d: en ? 'Ask your platform contact to finish onboarding and approve the venue.' : '请联系平台完成入驻审核，通过后即可在这里管理场地。',
    },
    unavailable: {
      t: en ? "Couldn't reach the server" : '暂时连不上服务器',
      d: en ? 'Check your network and reload the page.' : '请检查网络后刷新页面。',
    },
    no_session: {
      t: en ? 'Your session has ended' : '登录已过期',
      d: en ? 'Sign in again to continue.' : '请重新登录。',
    },
  }[reason];
  return (
    <div className="sheet">
      <div className="empty">
        <b>{copy.t}</b>
        {copy.d}
        {reason === 'no_session' ? (
          <div><a className="btn btn-primary" href="/login">{en ? 'Sign in' : '去登录'}</a></div>
        ) : (
          <div><a className="btn" href="">{en ? 'Reload' : '刷新'}</a></div>
        )}
        {reason === 'no_venue' ? (
          <>
            <div><a className="btn btn-primary" href="/business">{en ? 'Apply to open a venue' : '申请入驻开店'}</a></div>
            <JoinPaste locale={locale} />
          </>
        ) : null}
      </div>
    </div>
  );
}
