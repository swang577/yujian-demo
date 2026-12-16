'use client';

import { useRouter } from 'next/navigation';
import { useRef, useState } from 'react';
import { Banner, Button, Field, FormError } from '@/components/ui';
import { useI18n } from '@/components/i18n-provider';
import type { ApiError } from '@/lib/errors';
import { createActionKey } from '@/lib/idempotency';
import { createHousehold, listHouseholds } from '../lib/api';

/**
 * The backend ignores Idempotency-Key on households (gap G2), so double submit is guarded here:
 * one request in flight, no auto-retry, and after a network failure the list is re-read before retry is offered.
 */
export function HouseholdForm({ knownIds }: { knownIds: string[] }) {
  const { t } = useI18n();
  const router = useRouter();
  const [name, setName] = useState('');
  const [nameErr, setNameErr] = useState<string | null>(null);
  const [error, setError] = useState<ApiError | null>(null);
  const [note, setNote] = useState<{ tone: 'ok' | 'info'; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const inFlight = useRef(false);
  const key = useRef(createActionKey());

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (inFlight.current) return;
    const trimmed = name.trim();
    if (!trimmed || trimmed.length > 80) {
      setNameErr(t(trimmed ? 'member.err.tooLong' : 'member.err.required'));
      return;
    }
    setNameErr(null);
    setError(null);
    setNote(null);
    inFlight.current = true;
    setBusy(true);
    const r = await createHousehold(trimmed, key.current.get());
    if (r.ok) {
      key.current.renew();
      setName('');
      inFlight.current = false;
      setBusy(false);
      router.refresh();
      return;
    }
    if (r.status === 0) {
      // Network failure: the create may or may not have landed. Look before offering a retry.
      setNote({ tone: 'info', text: t('family.created.checking') });
      const list = await listHouseholds();
      const created = list.ok ? list.data.find((h) => !knownIds.includes(h.id) && h.name === trimmed) : undefined;
      if (created) {
        key.current.renew();
        setNote({ tone: 'ok', text: t('family.created.exists', { name: created.name }) });
        setName('');
        router.refresh();
      } else {
        setNote({ tone: 'info', text: t('family.created.missing') });
        setError(r.error);
      }
    } else {
      setError(r.error);
    }
    inFlight.current = false;
    setBusy(false);
  }

  return (
    <form className="form" onSubmit={submit} noValidate>
      <Field label={t('family.householdName')} hint={t('family.householdName.hint')} error={nameErr}>
        {(a) => <input {...a} className="input" type="text" maxLength={80} autoComplete="off" value={name} onChange={(e) => setName(e.target.value)} />}
      </Field>
      {note ? <Banner tone={note.tone}>{note.text}</Banner> : null}
      <FormError error={error} />
      <Button type="submit" busy={busy}>
        {busy ? t('family.creating') : t('family.createHousehold')}
      </Button>
    </form>
  );
}
