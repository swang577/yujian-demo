import { EmptyState } from '@aiyundong/ui';
import { readLocale } from '@/lib/locale';

export default async function NotFound() {
  const locale = await readLocale();
  return (
    <main style={{ padding: 48 }}>
      <EmptyState
        title={locale === 'en' ? 'Page not found' : '页面不存在'}
        description={locale === 'en' ? 'This page is not available.' : '没有找到这个页面。'}
      />
    </main>
  );
}
