'use client';

import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { useI18n } from '@/components/i18n-provider';
import { Button, Dialog, FormError } from '@/components/ui';
import { yuan } from '@/modules/booking/lib/logic';
import { useWrite } from '../lib/use-write';

/** Accept or decline a club invitation for an own member. */
export function AnswerInvite({ entryId, name, feeFen = 0 }: { entryId: string; name: string; feeFen?: number }) {
  const { t } = useI18n();
  const router = useRouter();
  const [answer, setAnswer] = useState<'accept' | 'decline' | null>(null);
  /** Accepted, but the place still waits for the fee. */
  const [offered, setOffered] = useState(false);
  const write = useWrite();
  const close = () => {
    setAnswer(null);
    write.clear();
    if (offered) router.refresh();
    setOffered(false);
  };

  async function confirm() {
    const result = await write.send<{ status?: string }>(`events/entries/${entryId}/${answer}`, {});
    if (result?.ok && result.data?.status === 'offered') return setOffered(true);
    if (result?.ok) {
      setAnswer(null);
      router.refresh();
    } else if (result) router.refresh();
  }

  return (
    <>
      {(['accept', 'decline'] as const).map((kind) => (
        <button key={kind} type="button" className={`btn ${kind === 'decline' ? 'o' : ''}`} aria-label={`${t(`ev.${kind}`)} ${name}`} onClick={() => setAnswer(kind)}>
          {t(`ev.${kind}`)}
        </button>
      ))}
      <Dialog
        open={answer !== null}
        title={answer ? t(`ev.${answer}.title`, { name }) : ''}
        onClose={close}
        footer={
          offered ? (
            <Button onClick={close}>{t('ev.close')}</Button>
          ) : (
          <>
            <Button variant="ghost" onClick={close} disabled={write.busy}>
              {t('common.cancel')}
            </Button>
            <Button variant={answer === 'decline' ? 'danger' : undefined} busy={write.busy} onClick={confirm}>
              {answer ? t(`ev.${answer}`) : ''}
            </Button>
          </>
          )
        }
      >
        {offered ? (
          <p role="status">{t('ev.invite.offered', { price: yuan(feeFen) })}</p>
        ) : answer ? (
          <p>{answer === 'accept' && feeFen > 0 ? t('ev.accept.body.paid', { price: yuan(feeFen) }) : t(`ev.${answer}.body`)}</p>
        ) : null}
        <FormError error={write.error} />
      </Dialog>
    </>
  );
}
