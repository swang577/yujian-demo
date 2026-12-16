import type { ApiFail } from '@/lib/api-result';
import { errorCopy } from '@/lib/errors';
import { getI18n } from '@/lib/i18n/server';
import { IconAlert } from './icons';
import { RetryButton } from './retry-button';

/** Server-rendered error state: mapped message, fix hint, reference id, retry. */
export async function ServerError({ error, title }: { error: ApiFail['error']; title?: string }) {
  const { t, locale } = await getI18n();
  const copy = errorCopy(error.code, locale);
  return (
    <div className="errorbox" role="alert">
      <IconAlert size={22} />
      <div>
        <p className="errorbox-title">{title ?? copy.message}</p>
        <p className="errorbox-hint">{copy.hint}</p>
        {error.requestId ? (
          <p className="errorbox-ref">
            {t('common.requestId')}: <code>{error.requestId}</code>
          </p>
        ) : null}
        <RetryButton />
      </div>
    </div>
  );
}
