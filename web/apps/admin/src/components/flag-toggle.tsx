'use client';

import type { Locale } from '@aiyundong/ui';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { flagPlan, type Plan } from '@/lib/forms';
import { ConfirmDialog } from './confirm-dialog';

export function FlagToggle({ flagKey, enabled, locale }: { flagKey: string; enabled: boolean; locale: Locale }) {
  const en = locale === 'en';
  const router = useRouter();
  const [plan, setPlan] = useState<Plan | null>(null);
  const [reference, setReference] = useState('');
  const [error, setError] = useState('');
  const needsReference = flagKey === 'payments.live' && !enabled;

  function ask() {
    const built = flagPlan(flagKey, !enabled, needsReference ? reference : '', locale);
    setError(built.ok ? '' : built.error);
    if (built.ok) setPlan(built.plan);
  }

  return (
    <div className="toggle">
      {needsReference ? (
        <input
          aria-label={en ? 'Counsel opinion reference' : '法务意见编号'}
          placeholder={en ? 'Counsel reference' : '法务意见编号'}
          value={reference}
          maxLength={200}
          onChange={(e) => setReference(e.target.value)}
        />
      ) : null}
      <button type="button" className="btn o sm" onClick={ask} aria-label={`${enabled ? (en ? 'Turn off' : '关闭') : en ? 'Turn on' : '开启'} ${flagKey}`}>
        {enabled ? (en ? 'Turn off' : '关闭') : en ? 'Turn on' : '开启'}
      </button>
      {error ? (
        <span className="field-error" role="alert">
          {error}
        </span>
      ) : null}
      {plan ? (
        <ConfirmDialog
          plan={plan}
          locale={locale}
          onClose={() => setPlan(null)}
          onDone={() => {
            setPlan(null);
            router.refresh();
          }}
        />
      ) : null}
    </div>
  );
}
