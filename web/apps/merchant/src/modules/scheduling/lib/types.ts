export type Resource = {
  id: string;
  locationId: string;
  type: string;
  name: string;
  slotMinutes: number;
  displayIndex: number;
  sportId: string | null;
  externalRef: string | null;
  status: string;
};

export type SlotStatus = 'free' | 'held' | 'booked' | 'blocked' | (string & {});

export type ScheduleSlot = {
  id: string;
  startAt: string;
  endAt: string;
  status: SlotStatus;
  displayLocal: { date: string; start: string; end: string };
};

export type Schedule = {
  timezone: string;
  resource: { id: string; type: string; name: string; displayIndex: number; slots: ScheduleSlot[] };
};

/** Editor model. Times are "HH:mm"; `end` may be "24:00" (midnight). Weekday index Monday = 0. */
export type Interval = { start: string; end: string };
export type ExceptionRow = { date: string; closed: boolean; start: string; end: string; reason: string };
export type HoursState = { week: Interval[][]; exceptions: ExceptionRow[] };

export type RuleDto = { dayOfWeek: number; startLocalTime: string; endLocalTime: string; effectiveFrom: string; effectiveTo: string | null };
export type ExceptionDto =
  | { localDate: string; closed: true; reason?: string }
  | { localDate: string; closed: false; startLocalTime: string; endLocalTime: string; reason?: string };
export type AvailabilityBody = { rules: RuleDto[]; exceptions: ExceptionDto[] };

export type BlockResult = { resourceId: string; startAt: string; endAt: string; status: string };

export const SLOT_MINUTES = [30, 45, 60, 90] as const;
export const MAX_RULES = 70;
export const MAX_EXCEPTIONS = 60;
export const MAX_INTERVALS_PER_DAY = 5;
export const HORIZON_DAYS = 15;
