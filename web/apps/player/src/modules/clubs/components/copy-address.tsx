'use client';

import { useState } from 'react';
import { useI18n } from '@/components/i18n-provider';

export function CopyAddress({ address }: { address: string }) {
  const { t } = useI18n();
  const [state, setState] = useState<'idle' | 'done' | 'failed'>('idle');
  async function copy() {
    try {
      await navigator.clipboard.writeText(address);
      setState('done');
    } catch {
      setState('failed');
    }
  }
  return (
    <span className="cl-act">
      <button type="button" className="btn o sm" onClick={copy}>
        {state === 'done' ? t('clubs.copied') : t('clubs.copy')}
      </button>
      <span role="status">{state === 'failed' ? t('clubs.copyFailed') : ''}</span>
    </span>
  );
}
