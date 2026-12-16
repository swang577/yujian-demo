import type { Locale } from '@aiyundong/ui';

/** No reindex endpoint exists yet, so the action is shown as unavailable instead of pretending to run. */
export function ReindexPlaceholder({ locale }: { locale: Locale }) {
  return (
    <button type="button" className="btn sm" disabled>
      {locale === 'en' ? 'Reindex · coming soon' : '重建索引 · 即将上线'}
    </button>
  );
}
