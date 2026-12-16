import type { Locale } from '@aiyundong/ui';
import type { ReactNode } from 'react';
import { describeAdminError } from '@/lib/console-errors';

export function PageHead({ title, sub, children }: { title: string; sub?: ReactNode; children?: ReactNode }) {
  return (
    <div className="pagehead">
      <div>
        <h1>{title}</h1>
        {sub ? <p>{sub}</p> : null}
      </div>
      {children}
    </div>
  );
}

export function Empty({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <div className="empty">
      <b>{title}</b>
      {children}
    </div>
  );
}

export function NoAccess({ title, locale }: { title: string; locale: Locale }) {
  const en = locale === 'en';
  return (
    <>
      <PageHead title={title} />
      <div className="sec">
        <Empty title={en ? 'Your account has no access to this page' : '当前账号没有权限访问此页面'}>
          {en ? 'Ask a super admin to grant access.' : '如需开通请联系超级管理员'}
        </Empty>
      </div>
    </>
  );
}

/** A failed read, with the fix hint and a retry link. */
export function LoadError({ code, locale, retry }: { code: string; locale: Locale; retry: string }) {
  const { message, hint } = describeAdminError(code, locale);
  return (
    <div className="empty" role="alert">
      <b>{message}</b>
      {hint} <a href={retry}>{locale === 'en' ? 'Retry' : '点此重试'}</a>
    </div>
  );
}

/** Filter or view switcher made of plain links. */
export function Tabs({ label, items, current }: { label: string; items: Array<{ id: string; href: string; text: string }>; current: string }) {
  return (
    <nav className="tabs" aria-label={label}>
      {items.map((item) => (
        <a key={item.id} href={item.href} className={item.id === current ? 'on' : undefined} aria-current={item.id === current ? 'page' : undefined}>
          {item.text}
        </a>
      ))}
    </nav>
  );
}
