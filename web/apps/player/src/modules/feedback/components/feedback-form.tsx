'use client';

import { useState } from 'react';
import { useI18n } from '@/components/i18n-provider';
import { FormError } from '@/components/ui';
import { apiRequest } from '@/lib/client-api';
import type { ApiError } from '@/lib/errors';

const CATEGORIES = ['bug', 'suggestion', 'complaint', 'other'] as const;

export function FeedbackForm() {
  const { t } = useI18n();
  const [category, setCategory] = useState<(typeof CATEGORIES)[number]>('suggestion');
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const [sent, setSent] = useState(false);
  const [error, setError] = useState<ApiError | null>(null);

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    if (busy || !message.trim()) return;
    setBusy(true);
    setError(null);
    setSent(false);
    const res = await apiRequest('POST', 'feedback', { category, message: message.trim(), platform: 'web' });
    setBusy(false);
    if (!res.ok) return setError(res.error);
    setMessage('');
    setSent(true);
  }

  return (
    <form className="svc-form" onSubmit={(e) => void submit(e)}>
      <label>
        {t('store.fb.category')}
        <select value={category} onChange={(e) => setCategory(e.target.value as typeof category)}>
          {CATEGORIES.map((c) => (
            <option key={c} value={c}>{t(`store.fb.${c}`)}</option>
          ))}
        </select>
      </label>
      <label>
        {t('store.fb.message')}
        <textarea required rows={6} maxLength={2000} value={message} onChange={(e) => setMessage(e.target.value)} />
      </label>
      <FormError error={error} />
      {sent ? <p className="booking-note" role="status">{t('store.fb.sent')}</p> : null}
      <button type="submit" className="btn" disabled={busy || !message.trim()} aria-busy={busy || undefined}>{t('store.fb.submit')}</button>
    </form>
  );
}
