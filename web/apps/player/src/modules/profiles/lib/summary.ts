import type { DictKey, Translate } from '@/lib/i18n';

export type SummaryRow = { label: string; value: string };

/**
 * Rows for one sport's profile, built from the fields of THAT sport only. The member DTO's `src`/`mod`
 * keep stale rows from earlier sports (gap G6), so they are never rendered directly (AT38).
 */
export function sportSummaryRows(sportId: string, profile: Record<string, unknown>, t: Translate): SummaryRow[] {
  const s = (v: unknown) => (typeof v === 'string' ? v : '');
  const rows: SummaryRow[] = [];
  if (sportId === 'fencing') {
    const weapon = s(profile.weapon);
    if (weapon) rows.push({ label: t('sport.fencing.weapon'), value: t(`sport.weapon.${weapon}` as DictKey) });
    const hand = s(profile.hand);
    if (hand) rows.push({ label: t('sport.hand.fencing'), value: t(`sport.hand.${hand}` as DictKey) });
    const grip = s(profile.grip);
    if (grip && (weapon === 'foil' || weapon === 'epee')) rows.push({ label: t('sport.grip'), value: t(`sport.grip.${grip}` as DictKey) });
    const lvl = s(profile.lvl);
    if (lvl) rows.push({ label: t('sport.lvl').replace(/（.*）|\(.*\)/, '').trim(), value: lvl });
  } else if (sportId === 'badminton') {
    const level = profile.level;
    if (typeof level === 'number' && level >= 1 && level <= 5) rows.push({ label: t('sport.level'), value: `${level} · ${t(`sport.level.${level}` as DictKey)}` });
    const hand = s(profile.hand);
    if (hand) rows.push({ label: t('sport.hand.badminton'), value: t(`sport.hand.${hand}` as DictKey) });
    for (const [key, label] of [['style', 'sport.style'], ['usualTension', 'sport.tension'], ['mainRacket', 'sport.racket']] as const) {
      const v = s(profile[key]);
      if (v) rows.push({ label: t(label).replace(/（.*）|\(.*\)/, '').trim(), value: v });
    }
  }
  return rows;
}
