import { readLocale } from '@/lib/locale';

export default async function ConsoleNotFound() {
  const en = (await readLocale()) === 'en';
  return (
    <div className="sec">
      <div className="empty">
        <b>{en ? 'Page not found' : '页面不存在'}</b>
        {en ? 'This page is not available.' : '没有找到这个页面。'}
      </div>
    </div>
  );
}
