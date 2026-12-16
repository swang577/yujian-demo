import { bff } from '@/lib/bff-client';

export type Alert = {
  seq: number;
  kind: 'new' | 'changed' | 'cancelled';
  refType: 'court_booking' | 'lesson_booking' | 'class_enrollment';
  refId: string;
  locationName: string;
  itemName: string;
  startsAt: string;
  createdAt: string;
  read: boolean;
};
export type AlertFeed = { items: Alert[]; unreadCount: number; unreadNewCount: number; latestSeq: number };

export const alertsApi = {
  list: () => bff<AlertFeed>('GET', 'booking-notices/merchant/alerts?limit=30'),
  read: (upTo: number) => bff<{ unreadCount: number }>('POST', 'booking-notices/merchant/alerts/read', { body: { upTo } }),
};

/** Ring when a new booking is waiting or anything newer arrived; never on the first poll. */
export function shouldRing(prev: Pick<AlertFeed, 'unreadNewCount' | 'latestSeq'> | null, next: Pick<AlertFeed, 'unreadNewCount' | 'latestSeq'>): boolean {
  return prev !== null && (next.unreadNewCount > prev.unreadNewCount || next.latestSeq > prev.latestSeq);
}
