import type { Review as SvcReview } from '@/lib/svc-types';

/** Shapes of the court-booking and commerce responses (backend source and WP0 section 6). */
export type SlotStatus = 'free' | 'held' | 'booked' | 'blocked';
export type CourtSlot = {
  id: string;
  startAt: string;
  endAt: string;
  status: SlotStatus;
  displayLocal: { date: string; start: string; end: string };
  priceFen: number | null;
};
export type Court = { id: string; name: string; displayIndex: number; slots: CourtSlot[] };
export type CourtGrid = { timezone: string; locationId: string; date: string; resources: Court[] };

export type CourtHold = { holdId: string; totalFen: number; expiresAt: string };

export type BookingStatus = 'draft' | 'confirmed' | 'cancelled' | 'checked_in';
export type CourtBooking = {
  id: string;
  orderId: string | null;
  status: BookingStatus;
  slotIds: string[];
  totalFen: number;
  startAt: string;
  endAt: string;
  checkedInAt: string | null;
  cancelledAt: string | null;
} & BookingExtra;

/** Present on every booking from the current backend; optional so older payloads still pass the guard. */
type BookingExtra = {
  payMethod?: 'online' | 'member_card' | 'package';
  freeCancelUntil?: string;
  forfeitedAt?: string | null;
  transferred?: boolean;
  locationId?: string;
  sportId?: string;
  pricingSnapshot?: { locationName?: string; resourceName?: string };
};

export type LessonBooking = {
  id: string;
  coachProfileId: string;
  memberId: string | null;
  lessonType: 'trial' | 'private';
  status: 'confirmed' | 'cancelled' | 'checked_in';
  startAt: string | null;
  endAt: string | null;
  totalFen?: number;
  slotIds?: string[];
} & BookingExtra;

export type OrderStatus = 'pending_payment' | 'paid' | 'fulfilled' | 'cancelled' | 'refunded' | 'partially_refunded';
export type DisplayStatus = { key: string; zh: string; en: string };
export type OrderLine = {
  id: string;
  lineType: string;
  refId: string | null;
  title: string;
  subtitle: string | null;
  amountFen: number;
  refundedFen: number;
  refundPendingFen?: number;
  displayStatus: DisplayStatus;
  metadata: Record<string, unknown>;
};
export type Order = {
  id: string;
  orderNo: string;
  status: OrderStatus;
  displayStatus: DisplayStatus;
  totalFen: number;
  discountFen: number;
  payableFen: number;
  expiresAt: string | null;
  paidAt: string | null;
  createdAt: string;
  lines: OrderLine[];
};
export type OrderPage = { items: Order[]; nextCursor: string | null };
export type PaymentIntent = { paymentIntentId: string; clientPayload: { prepayId: string } };
export type MemberPackages = { packages: { id: string; name: string | null; sessionBalance: number; expiresAt: string; status: string }[] };

export type Page<T> = { items: T[]; nextCursor: string | null };
export type MyCourtBooking = CourtBooking;
export type MyLessonBooking = LessonBooking & { coachName?: string | null; locationName?: string | null };
/** One class place of a member the user manages (GET /v1/classes/enrollments). */
export type Enrolment = {
  enrollmentId: string;
  sessionId: string;
  sessionStatus: 'scheduled' | 'cancelled';
  memberId: string;
  memberName: string;
  className: string;
  locationName: string;
  startsAt: string;
  endsAt: string;
  status: 'enrolled' | 'cancelled';
  checkedInAt: string | null;
  leaveAt: string | null;
  makeup: boolean;
  makeupForEnrollmentId: string | null;
};

export type Review = SvcReview;
export type ReviewList = { items: Review[] };
export type ReviewSummary = { averageRating: number | null; count: number };

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const str = (v: unknown): v is string => typeof v === 'string';
const int = (v: unknown): v is number => typeof v === 'number' && Number.isInteger(v);

export function isCourtGrid(v: unknown): v is CourtGrid {
  return (
    isObj(v) &&
    str(v.date) &&
    Array.isArray(v.resources) &&
    v.resources.every(
      (r) =>
        isObj(r) &&
        str(r.id) &&
        str(r.name) &&
        Array.isArray(r.slots) &&
        r.slots.every((s) => isObj(s) && str(s.id) && str(s.startAt) && str(s.status) && isObj(s.displayLocal) && (s.priceFen === null || int(s.priceFen))),
    )
  );
}
export function isCourtHold(v: unknown): v is CourtHold {
  return isObj(v) && str(v.holdId) && int(v.totalFen) && str(v.expiresAt);
}
export function isBooking(v: unknown): v is CourtBooking {
  return isObj(v) && str(v.id) && str(v.status) && int(v.totalFen) && str(v.startAt) && str(v.endAt);
}
export function isLessonBooking(v: unknown): v is LessonBooking {
  return isObj(v) && str(v.id) && str(v.coachProfileId) && str(v.status) && (v.startAt === null || str(v.startAt));
}
export function isOrder(v: unknown): v is Order {
  return (
    isObj(v) &&
    str(v.id) &&
    str(v.orderNo) &&
    str(v.status) &&
    int(v.payableFen) &&
    int(v.totalFen) &&
    isObj(v.displayStatus) &&
    Array.isArray(v.lines) &&
    v.lines.every((l) => isObj(l) && str(l.lineType) && str(l.title) && int(l.amountFen) && isObj(l.metadata))
  );
}
export function isOrderPage(v: unknown): v is OrderPage {
  return isObj(v) && Array.isArray(v.items) && v.items.every(isOrder) && (v.nextCursor === null || str(v.nextCursor));
}
export function isPaymentIntent(v: unknown): v is PaymentIntent {
  return isObj(v) && str(v.paymentIntentId) && isObj(v.clientPayload) && str(v.clientPayload.prepayId) && v.clientPayload.prepayId.length > 0;
}
export function isCheckInQr(v: unknown): v is { payload: string } {
  return isObj(v) && str(v.payload);
}
export function isMemberPackages(v: unknown): v is MemberPackages {
  return isObj(v) && Array.isArray(v.packages) && v.packages.every((p) => isObj(p) && str(p.id) && int(p.sessionBalance) && str(p.expiresAt));
}
export function isReviewList(v: unknown): v is ReviewList {
  return isObj(v) && Array.isArray(v.items) && v.items.every((r) => isObj(r) && str(r.id) && str(r.body) && int(r.rating));
}
export function isReviewSummary(v: unknown): v is ReviewSummary {
  return isObj(v) && int(v.count) && (v.averageRating === null || typeof v.averageRating === 'number');
}
const isPageOf = <T>(item: (v: unknown) => v is T) => (v: unknown): v is Page<T> =>
  isObj(v) && Array.isArray(v.items) && v.items.every(item) && (v.nextCursor === null || str(v.nextCursor));
export const isCourtBookingPage = isPageOf<MyCourtBooking>(isBooking);
export const isLessonBookingPage = isPageOf<MyLessonBooking>(isLessonBooking);
export function isEnrolment(v: unknown): v is Enrolment {
  return isObj(v) && str(v.enrollmentId) && str(v.sessionId) && str(v.memberId) && str(v.className) && str(v.startsAt) && str(v.status) && (v.leaveAt === null || str(v.leaveAt));
}
export const isEnrolmentPage = isPageOf<Enrolment>(isEnrolment);
