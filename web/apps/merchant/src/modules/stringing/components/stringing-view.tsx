'use client';

import { useState } from 'react';
import type { Locale } from '@/lib/i18n';
import { pick } from '@/lib/labels';
import { PriceList } from './price-list';
import { Queue } from './queue';

export function StringingView({ locale, role, locations, initialId }: { locale: Locale; role: string; locations: Array<{ id: string; name: string }>; initialId: string }) {
  const L = pick(locale);
  const [tab, setTab] = useState<'queue' | 'prices'>('queue');
  const [location, setLocation] = useState(initialId);
  return (
    <>
      <div className="actions toolbar">
        <div className="seg" role="group">
          <button type="button" aria-pressed={tab === 'queue'} onClick={() => setTab('queue')}>{L('工单', 'Work queue')}</button>
          <button type="button" aria-pressed={tab === 'prices'} onClick={() => setTab('prices')}>{L('价目与设置', 'Prices and settings')}</button>
        </div>
        {locations.length > 1 ? (
          <label className="field"><span className="sr-only">{L('门店', 'Location')}</span>
            <select value={location} onChange={(e) => setLocation(e.target.value)}>{locations.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}</select>
          </label>
        ) : null}
      </div>
      {tab === 'queue' ? <Queue key={location} locale={locale} role={role} locationId={location} /> : <PriceList key={location} locale={locale} role={role} locationId={location} />}
    </>
  );
}
