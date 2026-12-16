import { initialOf } from '@/lib/initial';
import { sportColor } from '@/lib/svc-types';

const portraits = new Map([
  ['韩征（示例）', 'left top'], ['苏岚（示例）', 'right top'],
  ['陈斌（示例）', 'left bottom'], ['许佳（示例）', 'right bottom'],
]);

/** Illustrations belong only to local fixtures. A real person's avatar must never be inferred from their name. */
export function SportAvatar({ name, sport, coach = false }: { name: string; sport?: string; coach?: boolean }) {
  const position = coach && process.env.APP_ENV === 'local' && portraits.get(name);
  const photo = sport === 'badminton' || sport === 'fencing' ? sport : null;
  const style = position
    ? { background: `url(/sports/demo-coaches.webp) ${position} / 200% 200% no-repeat` }
    : photo ? { background: `url(/sports/${photo}.webp) center / cover` } : { background: sportColor(sport) };
  return <span className="av" aria-hidden="true" style={{ ...style, flexShrink: 0 }}>
    {position || photo ? null : initialOf(name)}
  </span>;
}
