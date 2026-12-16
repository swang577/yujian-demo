import { EmptyState } from '@aiyundong/ui';
import { readLocale } from '@/lib/locale';

export default async function ConsoleNotFound() {
  const locale = await readLocale();
  return (
    <EmptyState
      title={locale === 'en' ? 'Page not found' : '页面不存在'}
      description={locale === 'en' ? 'This page is not available.' : '没有找到这个页面。'}
    />
  );
}
