import type { Slot } from './svc-types';

/**
 * A lesson holds one contiguous run of a coach's slots, of a length the coach allows. Tapping next
 * to the run extends it, tapping an end removes it, anything else starts again.
 */
export function toggleLessonSlot(selected: readonly Slot[], tapped: Slot, max: number): Slot[] {
  const at = selected.findIndex((s) => s.id === tapped.id);
  if (at >= 0) {
    if (at === 0) return selected.slice(1);
    if (at === selected.length - 1) return selected.slice(0, -1);
    return [tapped];
  }
  const first = selected[0];
  const last = selected[selected.length - 1];
  if (first && last && selected.length < max) {
    if (Date.parse(last.endAt) === Date.parse(tapped.startAt)) return [...selected, tapped];
    if (Date.parse(tapped.endAt) === Date.parse(first.startAt)) return [tapped, ...selected];
  }
  return [tapped];
}

/** Whether the run has a length the coach accepts. */
export function lengthAllowed(count: number, allowed: readonly number[] | undefined): boolean {
  return count > 0 && (allowed?.length ? allowed : [1]).includes(count);
}
