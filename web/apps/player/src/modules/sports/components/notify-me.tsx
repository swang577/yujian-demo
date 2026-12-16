'use client';

import Link from 'next/link';
import { useRef, useState } from 'react';
import { Button, FormError, Banner } from '@/components/ui';
import { useI18n } from '@/components/i18n-provider';
import { apiRequest } from '@/lib/client-api';
import { createActionKey } from '@/lib/idempotency';
import { errorCopy, type ApiError } from '@/lib/errors';

/** Closed sports only. Signed-out visitors are sent to login instead of being asked for a phone (R37). */
export function NotifyMe({ sportId, signedIn }: { sportId: string; signedIn: boolean }) {
  const { t, locale } = useI18n();
  const [state, setState] = useState<'idle' | 'busy' | 'done' | 'already'>('idle');
  const [error, setError] = useState<ApiError | null>(null);
  const keys = useRef(new Map<string, ReturnType<typeof createActionKey>>());

  if (!signedIn) {
    return (
      <Link href={`/login?next=${encodeURIComponent(`/sports/${sportId}`)}`} className="btn btn-secondary">
        {t('sport.notify.signin')}
      </Link>
    );
  }
  if (state === 'done') return <Banner tone="ok">{t('sport.notify.done')}</Banner>;
  if (state === 'already') return <Banner tone="info">{errorCopy('NOTIFY_ALREADY_REGISTERED', locale).message}</Banner>;

  async function register() {
    if (state === 'busy') return;
    setState('busy');
    setError(null);
    const key = keys.current.get(sportId) ?? createActionKey();
    keys.current.set(sportId, key);
    const r = await apiRequest('POST', `sports/${sportId}/notify-me`, {}, { idempotencyKey: key.get() });
    if (r.ok) {
      key.renew();
      setState('done');
    } else if (r.error.code === 'NOTIFY_ALREADY_REGISTERED') {
      setState('already');
    } else {
      setState('idle');
      setError(r.error);
    }
  }

  return (
    <div>
      <Button variant="secondary" onClick={register} busy={state === 'busy'}>
        {state === 'busy' ? t('sport.notifying') : t('sport.notify')}
      </Button>
      <FormError error={error} />
    </div>
  );
}
