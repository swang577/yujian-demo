'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { useI18n } from '@/components/i18n-provider';
import { Banner, Button, Chip, Dialog, FormError } from '@/components/ui';
import type { MemberSummary } from '@/modules/profiles/lib/types';
import { refusalFor, statusView } from '../lib/games';
import type { GameDetail } from '../lib/types';
import { useWrite } from '../lib/use-write';
import { CancelEntry } from './cancel-entry';
import { ReportButton } from './report-button';

export type PanelMember = MemberSummary & { dateOfBirth?: string };

/** Everything a visitor can do on a game: sign up, waitlist, cancel, host cancel and report. */
export function GamePanel({ game, signedIn, members, openSignup }: { game: GameDetail; signedIn: boolean; members: PanelMember[]; openSignup?: boolean }) {
  const { t } = useI18n();
  const router = useRouter();
  const division = game.divisions[0];
  const left = division ? Math.max(0, division.capacity - division.takenCount) : 0;
  const open = game.status === 'published' && game.signupState === 'open';
  const live = game.myEntries.filter((e) => e.status !== 'cancelled');
  const ended = new Date(game.endsAt) <= new Date();
  const [sheet, setSheet] = useState(Boolean(openSignup && signedIn && open));
  const [picked, setPicked] = useState<string[]>([]);
  const [fullNow, setFullNow] = useState(false);
  const [done, setDone] = useState('');
  const [dialog, setDialog] = useState<'cancel' | null>(null);
  const [reason, setReason] = useState('');
  const write = useWrite();
  const loginHref = `/login?next=${encodeURIComponent(`/meet/${game.id}`)}`;
  // W7: a place that is not there is only ever taken through the separate waitlist action.
  const waitlist = fullNow || left === 0 || picked.length > left;
  const nameOf = (memberId: string) => members.find((m) => m.id === memberId)?.name ?? t('games.someone');

  function openSheet() {
    write.clear();
    setFullNow(false);
    setPicked([]);
    setSheet(true);
  }

  async function register() {
    if (!division || picked.length === 0) return;
    const result = await write.send<{ entries: Array<{ status: string }> }>(`events/${game.id}/registrations`, {
      entries: picked.map((memberId) => ({ divisionId: division.id, memberId })),
      onFull: waitlist ? 'waitlist' : 'fail',
    });
    if (result?.ok) {
      setSheet(false);
      setDone(t(result.data.entries.some((e) => e.status === 'waitlisted') ? 'games.done.waitlisted' : 'games.done.confirmed'));
      router.refresh();
    } else if (result && result.error.code === 'EVENT_FULL') {
      setFullNow(true);
      router.refresh();
    }
  }

  async function cancelGame() {
    const result = await write.send(`events/${game.id}/cancel`, { reason: reason.trim() });
    if (result?.ok) {
      setDialog(null);
      router.refresh();
    }
  }

  const close = () => {
    setSheet(false);
    setDialog(null);
    write.clear();
  };

  return (
    <div className="sec stick cl-act">
      <h2>{t('games.signup')}</h2>
      {done ? <Banner tone="ok">{done}</Banner> : null}
      {live.map((entry) => {
        const status = statusView(entry.status);
        const name = nameOf(entry.memberId);
        return (
          <div key={entry.entryId} className="src cl-address">
            <b>{name}</b>
            <Chip tone={status.tone}>{t(status.key, { n: entry.queuePosition ?? '' })}</Chip>
            {game.status === 'published' && new Date(game.startsAt) > new Date() ? (
              <CancelEntry entryId={entry.entryId} name={name} waitlisted={entry.status === 'waitlisted'} />
            ) : null}
          </div>
        );
      })}
      {!open ? (
        <p className="soft">{t(game.status === 'cancelled' ? 'games.closed.cancelled' : game.signupState === 'not_open' ? 'games.closed.notOpen' : 'games.closed')}</p>
      ) : !signedIn ? (
        <Link className="btn" href={loginHref}>
          {t(left === 0 ? 'games.login.waitlist' : 'games.login.join')}
        </Link>
      ) : (
        <button type="button" className="btn" onClick={openSheet}>
          {t(left === 0 ? 'games.waitlist' : live.length ? 'games.joinMore' : 'games.join')}
        </button>
      )}
      {game.isHost && game.status === 'published' && !ended ? (
        <button type="button" className="btn o" onClick={() => (write.clear(), setDialog('cancel'))}>
          {t('games.host.cancel')}
        </button>
      ) : null}
      <ReportButton eventId={game.id} signedIn={signedIn} loginHref={loginHref} />

      <Dialog
        open={sheet}
        title={t('games.sheet.title')}
        onClose={close}
        footer={
          <>
            <Button variant="ghost" onClick={close} disabled={write.busy}>
              {t('common.cancel')}
            </Button>
            <Button busy={write.busy} disabled={picked.length === 0} onClick={register}>
              {t(waitlist ? 'games.waitlist' : 'games.confirm')}
            </Button>
          </>
        }
      >
        <p>{t(left === 0 ? 'games.sheet.full' : 'games.sheet.left', { n: left })}</p>
        {members.length === 0 ? (
          <p>
            {t('games.sheet.noMembers')} <Link href="/family">{t('games.sheet.addMember')}</Link>
          </p>
        ) : null}
        <fieldset className="ev-members">
          <legend className="sr-only">{t('games.sheet.who')}</legend>
          {division
            ? members.map((member) => {
                const refusal = refusalFor(member, division, game.myEntries, member.dateOfBirth);
                return (
                  <div key={member.id}>
                    <label>
                      <input
                        type="checkbox"
                        checked={picked.includes(member.id)}
                        disabled={refusal !== null}
                        onChange={(e) => {
                          write.clear();
                          setPicked((list) => (e.target.checked ? [...list, member.id] : list.filter((id) => id !== member.id)));
                        }}
                      />
                      <b>{member.name}</b>
                    </label>
                    {refusal ? (
                      <span className="soft">
                        {t(`games.refusal.${refusal}`)}
                        {refusal === 'consent' ? (
                          <>
                            {' '}
                            <Link href={`/family/members/${member.id}/consent`}>{t('games.refusal.consent.go')}</Link>
                          </>
                        ) : null}
                      </span>
                    ) : null}
                  </div>
                );
              })
            : null}
        </fieldset>
        {waitlist && picked.length > 0 ? <p>{t('games.sheet.waitNote')}</p> : null}
        <p className="soft">{t('games.sheet.free')}</p>
        <FormError error={write.error} />
      </Dialog>

      <Dialog
        open={dialog === 'cancel'}
        title={t('games.host.cancel')}
        onClose={close}
        footer={
          <>
            <Button variant="ghost" onClick={close} disabled={write.busy}>
              {t('games.keep')}
            </Button>
            <Button variant="danger" busy={write.busy} disabled={reason.trim().length < 2} onClick={cancelGame}>
              {t('games.host.confirm')}
            </Button>
          </>
        }
      >
        <p>{t('games.host.body')}</p>
        <label className="ev-field">
          {t('games.host.reason')}
          <textarea rows={3} maxLength={200} value={reason} onChange={(e) => setReason(e.target.value)} />
        </label>
        <FormError error={write.error} />
      </Dialog>
    </div>
  );
}
