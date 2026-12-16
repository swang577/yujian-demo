'use client';

import Link from 'next/link';
import { useState } from 'react';
import { useI18n } from '@/components/i18n-provider';
import { Banner, Button, FormError } from '@/components/ui';
import type { MemberSummary } from '@/modules/profiles/lib/types';
import { yuan } from '@/modules/booking/lib/logic';
import { statusView, typeKey } from '../lib/games';
import { inviteLink, stamp, verdictKey } from '../lib/tournaments';
import type { Division, Eligibility, RegisterResult } from '../lib/types';
import { useWrite } from '../lib/use-write';
import { PayEntry } from './pay-entry';

type Choice = { divisionId: string; memberId: string; partner: string };
const INVITE = 'invite';
const MAX_ENTRIES = 8;

/** Sign up oneself or family: pick divisions and members, then partners for pairs, then confirm. */
export function SignupFlow({
  eventId,
  rated,
  refundCutoffHours = 24,
  divisions,
  eligibility,
  members,
}: {
  eventId: string;
  rated: boolean;
  refundCutoffHours?: number;
  divisions: Division[];
  eligibility: Eligibility;
  members: MemberSummary[];
}) {
  const { t, locale } = useI18n();
  const write = useWrite();
  const [step, setStep] = useState<1 | 2 | 3>(1);
  const [picks, setPicks] = useState<Choice[]>([]);
  const [fullNow, setFullNow] = useState(false);
  const [result, setResult] = useState<RegisterResult | null>(null);
  const [copied, setCopied] = useState('');
  const [acknowledged, setAcknowledged] = useState(false);

  const byId = new Map(members.map((m) => [m.id, m]));
  const divisionOf = (id: string) => divisions.find((d) => d.id === id);
  const verdictsOf = (divisionId: string) => eligibility.divisions.find((d) => d.divisionId === divisionId)?.members ?? [];
  const pairs = picks.filter((p) => divisionOf(p.divisionId)?.entryUnit === 'pair');
  const left = (d: Division) => Math.max(0, d.capacity - d.takenCount);
  const waitlist = fullNow || divisions.some((d) => picks.filter((p) => p.divisionId === d.id).length > left(d));
  const partnersChosen = pairs.every((p) => p.partner !== '');
  const everyone = picks.flatMap((p) => [`${p.divisionId}:${p.memberId}`, ...(p.partner && p.partner !== INVITE ? [`${p.divisionId}:${p.partner}`] : [])]);
  const duplicated = new Set(everyone).size !== everyone.length;
  const nameOf = (id: string) => byId.get(id)?.name ?? t('games.someone');
  const feeOf = (id: string) => divisionOf(id)?.feeFen ?? 0;
  const price = (fen: number) => (fen > 0 ? yuan(fen) : t('ev.fee.free'));
  // Only places taken now are charged: a waitlisted pick or one awaiting an invited partner pays later.
  const waits = (p: Choice) => picks.filter((o) => o.divisionId === p.divisionId).indexOf(p) >= left(divisionOf(p.divisionId)!);
  const sum = (list: Choice[]) => list.reduce((n, p) => n + feeOf(p.divisionId), 0);
  const total = sum(picks);
  const laterWait = sum(picks.filter(waits));
  const laterPartner = sum(picks.filter((p) => !waits(p) && p.partner === INVITE));

  function toggle(divisionId: string, memberId: string, on: boolean) {
    write.clear();
    setFullNow(false);
    setPicks((list) => (on ? [...list, { divisionId, memberId, partner: '' }] : list.filter((p) => !(p.divisionId === divisionId && p.memberId === memberId))));
  }

  function partnerOptions(pick: Choice) {
    const division = divisionOf(pick.divisionId)!;
    const taken = new Set(picks.filter((p) => p !== pick && p.divisionId === pick.divisionId).flatMap((p) => [p.memberId, p.partner]));
    return verdictsOf(pick.divisionId)
      .filter((v) => v.eligible && v.memberId !== pick.memberId && !taken.has(v.memberId))
      .flatMap((v) => byId.get(v.memberId) ?? [])
      .filter((m) => division.genderRule !== 'mixed' || m.sex !== byId.get(pick.memberId)?.sex);
  }

  async function submit() {
    const sent = await write.send<RegisterResult>(`events/${eventId}/registrations`, {
      entries: picks.map((p) => ({
        divisionId: p.divisionId,
        memberId: p.memberId,
        ...(divisionOf(p.divisionId)?.entryUnit === 'pair' ? { partner: p.partner === INVITE ? { invite: true } : { memberId: p.partner } } : {}),
      })),
      onFull: waitlist ? 'waitlist' : 'fail',
    });
    if (sent?.ok) setResult(sent.data);
    else if (sent && sent.error.code === 'EVENT_FULL') setFullNow(true);
  }

  async function copy(code: string) {
    await navigator.clipboard?.writeText(inviteLink(window.location.origin, code)).then(
      () => setCopied(code),
      () => setCopied(''),
    );
  }

  if (result) {
    return (
      <div className="sec" aria-live="polite">
        <Banner tone="ok">{t('ev.done')}</Banner>
        {result.entries.map((entry) => {
          const status = statusView(entry.status);
          return (
            <div key={entry.id} className="src">
              <b>
                {nameOf(entry.memberId)} · {divisionOf(entry.divisionId)?.name}
              </b>
              <span>{entry.status === 'invited' ? t('ev.status.partner') : t(status.key, { n: entry.queuePosition ?? '' })}</span>
            </div>
          );
        })}
        {result.paymentRequired && result.registrationId ? (
          <PayEntry
            registrationId={result.registrationId}
            totalFen={result.totalFen ?? 0}
            expiresAt={result.holdExpiresAt}
            auto={result.invites.length === 0}
          />
        ) : null}
        {result.invites.length ? <p>{t('ev.done.invite')}</p> : null}
        {result.invites.map((invite) => (
          <div key={invite.entryId} className="ev-invite">
            <label className="ev-field">
              {t('ev.invite.link')}
              <input readOnly value={inviteLink(window.location.origin, invite.code)} onFocus={(e) => e.target.select()} />
            </label>
            {invite.expiresAt ? <span className="soft">{t('ev.invite.expires', { time: stamp(invite.expiresAt, locale) })}</span> : null}
            <Button onClick={() => copy(invite.code)}>{t(copied === invite.code ? 'ev.invite.copied' : 'ev.invite.copy')}</Button>
          </div>
        ))}
        <p className="ev-nav">
          <Link className="btn" href="/me/signups">
            {t('ev.toMine')}
          </Link>
          <Link className="btn o" href={`/events/${eventId}`}>
            {t('ev.backToEvent')}
          </Link>
        </p>
      </div>
    );
  }

  return (
    <div className="sec">
      <p className="soft" aria-live="polite">
        {t('ev.step', { n: step })}
      </p>
      <h2>{t(`ev.step${step}`)}</h2>

      {step === 1 ? (
        <>
          {members.length === 0 ? (
            <p>
              {t('games.sheet.noMembers')} <Link href="/family/members/new">{t('games.sheet.addMember')}</Link>
            </p>
          ) : null}
          {divisions.map((division) => (
            <fieldset key={division.id} className="ev-members">
              <legend>
                <b>{division.name}</b>{' '}
                <span className="soft">
                  {[t(typeKey(division)), division.entryUnit === 'pair' ? t('ev.pair') : '', left(division) ? t('ev.places.left', { n: left(division) }) : t('ev.places.full'), price(division.feeFen ?? 0)].filter(Boolean).join(' · ')}
                </span>
              </legend>
              {verdictsOf(division.id).map((verdict) => {
                const member = byId.get(verdict.memberId);
                if (!member) return null;
                return (
                  <div key={member.id}>
                    <label>
                      <input
                        type="checkbox"
                        disabled={!verdict.eligible}
                        checked={picks.some((p) => p.divisionId === division.id && p.memberId === member.id)}
                        onChange={(e) => toggle(division.id, member.id, e.target.checked)}
                      />
                      <b>{member.name}</b>
                    </label>
                    {!verdict.eligible ? (
                      <span className="soft">
                        {t(verdictKey(verdict))}
                        {verdictKey(verdict) === 'games.refusal.consent' ? (
                          <>
                            {' '}
                            <Link href={`/family/members/${member.id}/consent`}>{t('games.refusal.consent.go')}</Link>
                          </>
                        ) : null}
                      </span>
                    ) : null}
                  </div>
                );
              })}
            </fieldset>
          ))}
          {picks.length > MAX_ENTRIES ? <p role="alert">{t('ev.too.many')}</p> : null}
        </>
      ) : null}

      {step === 2 ? (
        <>
          {pairs.map((pick) => (
            <label key={`${pick.divisionId}:${pick.memberId}`} className="ev-field">
              {t('ev.partner', { name: nameOf(pick.memberId) })} · {divisionOf(pick.divisionId)?.name}
              <select value={pick.partner} onChange={(e) => setPicks((list) => list.map((p) => (p === pick ? { ...p, partner: e.target.value } : p)))}>
                <option value="">{t('ev.partner.choose')}</option>
                {partnerOptions(pick).map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.name}
                  </option>
                ))}
                <option value={INVITE}>{t('ev.partner.invite')}</option>
              </select>
            </label>
          ))}
          <p className="soft">{t('ev.partner.note')}</p>
          {duplicated ? <p role="alert">{t('ev.partner.dup')}</p> : null}
        </>
      ) : null}

      {step === 3 ? (
        <>
          {picks.map((pick) => (
            <div key={`${pick.divisionId}:${pick.memberId}`} className="src">
              <b>
                {[nameOf(pick.memberId), pick.partner === INVITE ? t('ev.partner.invite') : pick.partner ? nameOf(pick.partner) : ''].filter(Boolean).join(' + ')} · {divisionOf(pick.divisionId)?.name}
              </b>
              <span className="num">{price(feeOf(pick.divisionId))}</span>
            </div>
          ))}
          <div className="row t">
            <span>{t(total ? 'ev.total.now' : 'ev.total')}</span>
            <span className="num">{total ? yuan(total - laterWait - laterPartner) : price(0)}</span>
          </div>
          {(
            [
              ['ev.later.partner', laterPartner],
              ['ev.later.wait', laterWait],
            ] as const
          ).map(([key, fen]) =>
            fen ? (
              <div key={key} className="row">
                <span>{t(key)}</span>
                <span className="num">{yuan(fen)}</span>
              </div>
            ) : null,
          )}
          {total > 0 ? (
            <>
              <p className="soft">{t('ev.total.note')}</p>
              <p className="soft">{t('ev.refund.paid', { n: refundCutoffHours })}</p>
            </>
          ) : (
            <p className="soft">{t('ev.refund.free')}</p>
          )}
          {rated ? (
            <>
              <p className="soft">
                {t('ev.rated.note')} {t('ev.rated.listing')}
              </p>
              <label className="rk-ack">
                <input type="checkbox" checked={acknowledged} onChange={(e) => setAcknowledged(e.target.checked)} />
                {t('ev.rated.ack')}
              </label>
            </>
          ) : null}
          <p className="soft">{t('ev.visibility')}</p>
          {waitlist ? <Banner tone="warn">{t('ev.full.note')}</Banner> : null}
          <FormError error={write.error} />
        </>
      ) : null}

      <p className="ev-nav">
        {step > 1 ? (
          <Button variant="ghost" disabled={write.busy} onClick={() => (write.clear(), setStep(step === 3 && pairs.length ? 2 : 1))}>
            {t('ev.back')}
          </Button>
        ) : null}
        {step === 1 ? (
          <Button disabled={picks.length === 0 || picks.length > MAX_ENTRIES} onClick={() => setStep(pairs.length ? 2 : 3)}>
            {t('ev.next')}
          </Button>
        ) : step === 2 ? (
          <Button disabled={!partnersChosen || duplicated} onClick={() => setStep(3)}>
            {t('ev.next')}
          </Button>
        ) : (
          <Button busy={write.busy} disabled={rated && !acknowledged} onClick={submit}>
            {t(waitlist ? 'ev.confirm.wait' : 'ev.confirm')}
          </Button>
        )}
      </p>
    </div>
  );
}
