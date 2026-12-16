import Link from 'next/link';
import type { Locale } from '@/lib/i18n';
import { cbt } from '../messages';

/** Server-rendered location chooser (only shown when the tenant has more than one location). */
export function LocationPicker({ locale, base, locations, activeId }: { locale: Locale; base: string; locations: Array<{ id: string; name: string }>; activeId: string }) {
  if (locations.length < 2) return null;
  return (
    <nav className="actions" aria-label={cbt(locale).locLabel} style={{ marginBottom: 14 }}>
      <span style={{ color: 'var(--ink-soft)', fontSize: 13 }}>{cbt(locale).locLabel}</span>
      {locations.map((l) => (
        <Link key={l.id} className={`btn btn-sm${l.id === activeId ? ' btn-primary' : ''}`} href={`${base}?loc=${l.id}`} aria-current={l.id === activeId ? 'true' : undefined}>
          {l.name}
        </Link>
      ))}
    </nav>
  );
}
