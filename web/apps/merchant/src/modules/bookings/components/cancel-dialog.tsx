'use client';

import { ConfirmDialog } from '@/components/confirm-dialog';
import { LoadState } from '@/components/load-state';
import type { Locale } from '@/lib/i18n';
import { pick } from '@/lib/labels';
import { useAction } from '@/lib/use-action';
import { useLoad } from '@/lib/use-load';
import { bookingsApi, type BookingType, type CancellationQuote } from '../lib/api';
import { CancelSummary } from './cancel-summary';

export type CancelTarget = { type: BookingType; id: string; label: string };
type Props = {
  locale: Locale;
  target: CancelTarget | null;
  onClose: () => void;
  onDone: () => void;
  quote?: typeof bookingsApi.cancellationQuote;
  cancel?: (type: BookingType, id: string, acknowledge: boolean, key: string) => Promise<unknown>;
};

/** Quote first, then confirm: the dialog names the refund or forfeit before anything happens. */
export function CancelDialog(props: Props) {
  return props.target ? <Body key={props.target.id} {...props} target={props.target} /> : null;
}

function Body({ locale, target, onClose, onDone, quote = bookingsApi.cancellationQuote, cancel = bookingsApi.cancel }: Props & { target: CancelTarget }) {
  const L = pick(locale);
  const act = useAction();
  const { data, error, loading, reload } = useLoad<CancellationQuote>(`${target.type}|${target.id}`, () => quote(target.type, target.id));

  async function confirm() {
    if (!data) return;
    if (await act.run(`cancel|${target.id}|${data.requiresAcknowledgement}`, (key) => cancel(target.type, target.id, data.requiresAcknowledgement, key))) onDone();
    else reload();
  }

  return (
    <ConfirmDialog
      locale={locale}
      open
      danger
      title={target.type === 'court_booking' ? L('取消这笔预订？', 'Cancel this booking?') : L('取消这节课？', 'Cancel this lesson?')}
      confirmLabel={target.type === 'court_booking' ? L('确认取消预订', 'Cancel the booking') : L('确认取消课程', 'Cancel the lesson')}
      busy={act.busy}
      disabled={!data?.cancellable}
      error={act.error}
      onConfirm={() => void confirm()}
      onClose={onClose}
    >
      {target.label ? <p>{target.label}</p> : null}
      <LoadState locale={locale} loading={loading} error={error} onRetry={reload} has={data !== null} />
      {data ? <CancelSummary locale={locale} quote={data} /> : null}
    </ConfirmDialog>
  );
}
