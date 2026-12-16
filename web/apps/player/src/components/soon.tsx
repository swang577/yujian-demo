import type { Translate } from '@/lib/i18n';

/** A demo section whose data or screen does not exist yet: the demo's card, no invented content. */
export function SoonBlock({ t, note }: { t: Translate; note: string }) {
  return (
    <div className="sec soon-block">
      <span className="tag">{t('landing.soon')}</span>
      <p>{note}</p>
    </div>
  );
}

/** The demo's section header: title, sub line and an optional "more" link. */
export function SectionHead({ title, sub, children, id }: { title: string; sub?: string; children?: React.ReactNode; id?: string }) {
  return (
    <div className="sh">
      <div>
        <h2 id={id}>{title}</h2>
        {sub ? <p>{sub}</p> : null}
      </div>
      {children}
    </div>
  );
}
