'use client';

import type { Locale } from '@aiyundong/ui';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { sportOpenPlan } from '@/lib/forms';
import { ConfirmDialog } from './confirm-dialog';

export function SportOpenButton({ sportId, name, open, locale }: { sportId: string; name: string; open: boolean; locale: Locale }) {
  const en = locale === 'en';
  const router = useRouter();
  const [asking, setAsking] = useState(false);
  return (
    <>
      <button type="button" className="btn o sm" onClick={() => setAsking(true)}>
        {open ? (en ? 'Close sport' : '关闭项目') : en ? 'Open sport' : '开放项目'}
      </button>
      {asking ? (
        <ConfirmDialog
          plan={sportOpenPlan(sportId, name, !open, locale)}
          locale={locale}
          onClose={() => setAsking(false)}
          onDone={() => {
            setAsking(false);
            router.refresh();
          }}
        />
      ) : null}
    </>
  );
}
