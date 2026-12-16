'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';
import { Banner, Button, FormError, Spinner } from '@/components/ui';
import { IconCheck } from '@/components/icons';
import { useI18n } from '@/components/i18n-provider';
import type { ApiResult } from '@/lib/api-result';
import type { ApiError } from '@/lib/errors';
import { createActionKey } from '@/lib/idempotency';
import { getMember } from '@/modules/profiles/lib/api';
import type { Member } from '@/modules/profiles/lib/types';
import { guardianConsent } from '../lib/api';

export const POLL_INTERVAL_MS = 1000;
export const POLL_MAX_TRIES = 15;

type Api = {
  consent: (memberId: string, version: string, key: string) => Promise<ApiResult<{ granted: boolean }>>;
  member: (memberId: string) => Promise<ApiResult<Member>>;
};
const realApi: Api = { consent: guardianConsent, member: getMember };

type Phase = 'form' | 'sending' | 'activating' | 'slow' | 'done';

/**
 * Order is mandatory: why, what is shared and with whom, document link, checkbox, confirm.
 * With no published `children_privacy` document the panel shows the blocked state and never sends a request (R17).
 */
export function ConsentPanel({
  member,
  version,
  docsError,
  api = realApi,
}: {
  member: { id: string; name: string; status: 'active' | 'pending_consent' };
  /** Published children_privacy version from the document list, or null when none exists (gap G1). */
  version: string | null;
  docsError?: boolean;
  api?: Api;
}) {
  const { t } = useI18n();
  const router = useRouter();
  const [checked, setChecked] = useState(false);
  const [phase, setPhase] = useState<Phase>('form');
  const [error, setError] = useState<ApiError | null>(null);
  const inFlight = useRef(false);
  const key = useRef(createActionKey());
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);

  if (member.status === 'active' && phase === 'form') {
    return (
      <Banner tone="ok" action={<Link href={`/family/members/${member.id}`} className="btn btn-secondary btn-sm">{t('consent.done.cta', { name: member.name })}</Link>}>
        {t('consent.already', { name: member.name })}
      </Banner>
    );
  }

  async function poll(): Promise<boolean> {
    for (let i = 0; i < POLL_MAX_TRIES; i += 1) {
      await new Promise((resolve) => setTimeout(resolve, POLL_INTERVAL_MS));
      if (!alive.current) return false;
      const r = await api.member(member.id);
      if (r.ok && r.data.status === 'active') return true;
    }
    return false;
  }

  async function confirm() {
    if (!checked || inFlight.current || !version) return;
    inFlight.current = true;
    setError(null);
    setPhase('sending');
    const r = await api.consent(member.id, version, key.current.get());
    if (!r.ok) {
      inFlight.current = false;
      setPhase('form');
      setError(r.error);
      return;
    }
    key.current.renew();
    setPhase('activating');
    const active = await poll();
    if (!alive.current) return;
    inFlight.current = false;
    setPhase(active ? 'done' : 'slow');
    if (active) router.refresh();
  }

  async function refreshStatus() {
    const r = await api.member(member.id);
    if (r.ok && r.data.status === 'active') {
      setPhase('done');
      router.refresh();
    }
  }

  if (phase === 'done') {
    return (
      <Banner tone="ok" action={<Link href={`/family/members/${member.id}`} className="btn btn-primary btn-sm">{t('consent.done.cta', { name: member.name })}</Link>}>
        {t('consent.done', { name: member.name })}
      </Banner>
    );
  }

  return (
    <div className="consent">
      <section aria-labelledby="c-why" className="consent-block">
        <h2 id="c-why" className="sectionhead">{t('consent.why.title')}</h2>
        <p>{t('consent.why')}</p>
      </section>
      <section aria-labelledby="c-what" className="consent-block">
        <h2 id="c-what" className="sectionhead">{t('consent.what.title')}</h2>
        <p>{t('consent.what')}</p>
        <p className="row-meta">{t('consent.idNote')}</p>
      </section>
      <section aria-labelledby="c-who" className="consent-block">
        <h2 id="c-who" className="sectionhead">{t('consent.who.title')}</h2>
        <p>{t('consent.who')}</p>
        <p className="row-meta">{t('consent.withdraw')}</p>
      </section>

      {docsError ? (
        <Banner tone="danger">{t('consent.docsError')}</Banner>
      ) : version === null ? (
        <Banner tone="warn">
          <strong>{t('consent.blocked.title')}</strong>
          <br />
          {t('consent.blocked')}
          <br />
          <span className="row-meta">{t('consent.blocked.hint')}</span>
        </Banner>
      ) : (
        <>
          <p className="consent-doc">
            <Link href={`/legal/children_privacy/${version}`} target="_blank" rel="noopener">
              {t('consent.doc')}
            </Link>{' '}
            <span className="row-meta">{t('consent.doc.version', { v: version })}</span>
          </p>
          <label className="check">
            <input type="checkbox" checked={checked} disabled={phase !== 'form'} onChange={(e) => setChecked(e.target.checked)} />
            <span>{t('consent.check')}</span>
          </label>
          <FormError error={error} />
          <div className="actions" aria-live="polite">
            <Button onClick={confirm} disabled={!checked || phase !== 'form'} busy={phase === 'sending'}>
              {t('consent.confirm')}
            </Button>
            {phase === 'activating' ? (
              <p className="inline-status">
                <Spinner /> {t('consent.activating')}
              </p>
            ) : null}
            {phase === 'slow' ? (
              <>
                <p className="inline-status">
                  <IconCheck size={18} /> {t('consent.activatingSlow')}
                </p>
                <Button variant="secondary" onClick={refreshStatus}>
                  {t('consent.refresh')}
                </Button>
              </>
            ) : null}
          </div>
        </>
      )}
    </div>
  );
}
