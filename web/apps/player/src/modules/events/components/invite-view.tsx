'use client';

import Link from 'next/link';
import { useCallback, useEffect, useRef, useState } from 'react';
import { useI18n } from '@/components/i18n-provider';
import { Banner, Button, FormError } from '@/components/ui';
import { apiRequest } from '@/lib/client-api';
import type { ApiError } from '@/lib/errors';
import type { MemberSummary } from '@/modules/profiles/lib/types';
import { typeKey, whenText } from '../lib/games';
import { INVITE_STORE as STORE, parseInviteCode, stamp, verdictKey } from '../lib/tournaments';
import { yuan } from '@/modules/booking/lib/logic';
import type { InvitePreview } from '../lib/types';
import { useWrite } from '../lib/use-write';

/** A code the server refuses for good: forgotten, so the next account in this tab is not offered it. */
const DEAD = ['INVITE_INVALID', 'INVITE_EXPIRED', 'INVITE_DECLINED'];

export function InviteView({ signedIn, members }: { signedIn: boolean; members: MemberSummary[] }) {
  const { t, locale } = useI18n();
  const write = useWrite();
  const [code, setCode] = useState<string | null>(null);
  const [input, setInput] = useState('');
  const [invite, setInvite] = useState<InvitePreview | null>(null);
  const [error, setError] = useState<ApiError | null>(null);
  const [busy, setBusy] = useState(false);
  const [member, setMember] = useState('');
  const [done, setDone] = useState<string | null>(null);
  const asked = useRef('');

  const open = useCallback(
    async (next: string) => {
      setCode(next);
      sessionStorage.setItem(STORE, next);
      if (!signedIn) return;
      asked.current = next;
      setBusy(true);
      setError(null);
      const result = await apiRequest<InvitePreview>('POST', 'events/invite-preview', { code: next });
      setBusy(false);
      if (result.ok) {
        setInvite(result.data);
        setMember(result.data.members.find((m) => m.eligible)?.memberId ?? '');
      } else {
        if (DEAD.includes(result.error.code)) sessionStorage.removeItem(STORE);
        setError(result.error);
      }
    },
    [signedIn],
  );

  useEffect(() => {
    const read = () => {
      const found = parseInviteCode(window.location.hash) ?? parseInviteCode(sessionStorage.getItem(STORE) ?? '');
      // one look-up per code: attempts are rate limited
      if (found && found !== asked.current) void open(found);
    };
    read();
    window.addEventListener('hashchange', read);
    return () => window.removeEventListener('hashchange', read);
  }, [open]);

  function reset() {
    sessionStorage.removeItem(STORE);
    history.replaceState(null, '', window.location.pathname);
    asked.current = '';
    setCode(null);
    setInvite(null);
    setError(null);
    setInput('');
    write.clear();
  }

  async function accept() {
    if (!code || !member) return;
    const result = await write.send<{ status: string }>('events/invite-accept', { code, memberId: member });
    if (result?.ok) {
      sessionStorage.removeItem(STORE);
      history.replaceState(null, '', window.location.pathname);
      setDone(result.data.status);
    } else if (result && DEAD.includes(result.error.code)) sessionStorage.removeItem(STORE);
  }

  if (done) {
    return (
      <div className="sec" aria-live="polite">
        <Banner tone={done === 'offered' ? 'warn' : 'ok'}>
          {done === 'offered'
            ? t('ev.invite.offered', { price: yuan(invite?.division.feeFen ?? 0) })
            : t(done === 'confirmed' ? 'ev.invite.accepted' : 'ev.invite.joined')}
        </Banner>
        <p className="ev-nav">
          <Link className="btn" href="/me/signups">
            {t('ev.toMine')}
          </Link>
        </p>
      </div>
    );
  }

  if (!code) {
    const parsed = parseInviteCode(input);
    return (
      <form
        className="sec ev-form"
        onSubmit={(e) => {
          e.preventDefault();
          if (parsed) void open(parsed);
        }}
      >
        <label className="ev-field">
          {t('ev.invite.paste')}
          <input value={input} autoComplete="off" onChange={(e) => setInput(e.target.value)} />
        </label>
        <p className="ev-nav">
          <Button type="submit" disabled={!parsed}>
            {t('ev.invite.open')}
          </Button>
        </p>
      </form>
    );
  }

  if (!signedIn) {
    return (
      <div className="sec">
        <p className="ev-nav">
          <Link className="btn" href="/login?next=%2Finvite">
            {t('ev.invite.login')}
          </Link>
        </p>
      </div>
    );
  }

  const nameOf = (id: string) => members.find((m) => m.id === id)?.name ?? t('games.someone');
  return (
    <div className="sec" aria-live="polite" aria-busy={busy}>
      {busy ? <p className="soft">{t('common.loading')}</p> : null}
      <FormError error={error} />
      {invite ? (
        <>
          <h2>{t('ev.invite.from', { name: invite.inviter })}</h2>
          <div className="src">
            <b>{invite.event.title}</b>
            <span>{whenText(invite.event.startsAt, invite.event.endsAt, locale)}</span>
          </div>
          <div className="src">
            {invite.division.name} · {t(typeKey(invite.division))}
            <span>{[invite.event.venue?.name, invite.division.feeFen ? yuan(invite.division.feeFen) : t('ev.fee.free')].filter(Boolean).join(' · ')}</span>
          </div>
          {invite.expiresAt ? <p className="soft">{t('ev.invite.expires', { time: stamp(invite.expiresAt, locale) })}</p> : null}
          <fieldset className="ev-members">
            <legend>{t('ev.invite.who')}</legend>
            {invite.members.map((verdict) => (
              <div key={verdict.memberId}>
                <label>
                  <input type="radio" name="member" disabled={!verdict.eligible} checked={member === verdict.memberId} onChange={() => setMember(verdict.memberId)} />
                  <b>{nameOf(verdict.memberId)}</b>
                </label>
                {!verdict.eligible ? (
                  <span className="soft">
                    {t(verdictKey(verdict))}
                    {verdictKey(verdict) === 'games.refusal.consent' ? (
                      <>
                        {' '}
                        <Link href={`/family/members/${verdict.memberId}/consent`}>{t('games.refusal.consent.go')}</Link>
                      </>
                    ) : null}
                  </span>
                ) : null}
              </div>
            ))}
          </fieldset>
          {invite.division.feeFen ? <p className="soft">{t('ev.invite.fee', { price: yuan(invite.division.feeFen) })}</p> : null}
          <p className="soft">{t('ev.visibility')}</p>
          <p className="soft">{t('ev.invite.hint')}</p>
          <FormError error={write.error} />
        </>
      ) : null}
      <p className="ev-nav">
        {invite ? (
          <Button busy={write.busy} disabled={!member} onClick={accept}>
            {t('ev.invite.accept')}
          </Button>
        ) : null}
        <Button variant="ghost" onClick={reset}>
          {t('ev.invite.other')}
        </Button>
      </p>
    </div>
  );
}
