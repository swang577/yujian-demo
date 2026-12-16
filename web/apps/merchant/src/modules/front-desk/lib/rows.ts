import type { DaySheetRow } from '@/lib/backend';

export type RowKind = 'class' | 'lesson' | 'court';
export function rowKind(row: DaySheetRow): RowKind {
  if (row.kind === 'class_session') return 'class';
  return row.bookingType === 'lesson_booking' ? 'lesson' : 'court';
}
