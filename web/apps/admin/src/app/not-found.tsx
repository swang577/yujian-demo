import { readLocale } from '@/lib/locale';

export default async function NotFound() {
  const en = (await readLocale()) === 'en';
  return (
    <main className="wrap main">
      <div className="sec">
        <div className="empty">
          <b>{en ? 'Page not found' : '页面不存在'}</b>
          {en ? 'This page is not available.' : '没有找到这个页面。'}
          <p>
            <a className="btn sm" href="/">
              {en ? 'Back to dashboard' : '回到工作台'}
            </a>
          </p>
        </div>
      </div>
    </main>
  );
}
