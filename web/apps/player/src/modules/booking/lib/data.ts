import 'server-only';
import { redirect } from 'next/navigation';
import { cache } from 'react';
import { serverGet } from '@/lib/server-fetch';
import type { ApiResult } from '@/lib/api-result';
import { isUuid } from '@/lib/uuid';
import {
  isBooking,
  isCourtBookingPage,
  isEnrolmentPage,
  isLessonBookingPage,
  isCourtGrid,
  isLessonBooking,
  isMemberPackages,
  isOrder,
  isOrderPage,
  isReviewList,
  isReviewSummary,
  type CourtBooking,
  type CourtGrid,
  type Enrolment,
  type MyCourtBooking,
  type MyLessonBooking,
  type Page,
  type LessonBooking,
  type MemberPackages,
  type Order,
  type OrderPage,
  type ReviewList,
  type ReviewSummary,
} from './types';

/** An expired access token is renewed and the page is loaded again. */
export function renewOn401<T>(result: ApiResult<T>, path: string): ApiResult<T> {
  if (!result.ok && result.status === 401) redirect(`/api/auth/renew?next=${encodeURIComponent(path)}`);
  return result;
}

const missing = { ok: false, status: 404, error: { code: 'NOT_FOUND' } } as const;

export const loadGrid = cache(async (locationId: string, date: string): Promise<ApiResult<CourtGrid>> =>
  serverGet(`court-booking/venues/${locationId}/grid?date=${date}`, isCourtGrid),
);
export const loadOrders = cache(async (): Promise<ApiResult<OrderPage>> => serverGet('orders?limit=50', isOrderPage));
export type BookingScope = 'upcoming' | 'past';
export const loadMyCourtBookings = cache(async (scope: BookingScope): Promise<ApiResult<Page<MyCourtBooking>>> =>
  serverGet(`court-booking/bookings?scope=${scope}&limit=20`, isCourtBookingPage),
);
export const loadMyLessonBookings = cache(async (scope: BookingScope): Promise<ApiResult<Page<MyLessonBooking>>> =>
  serverGet(`coaching/lesson-bookings?scope=${scope}&limit=20`, isLessonBookingPage),
);
export const loadEnrolments = cache(async (scope: BookingScope, memberId?: string): Promise<ApiResult<Page<Enrolment>>> =>
  serverGet(`classes/enrollments?scope=${scope}&limit=20${memberId && isUuid(memberId) ? `&memberId=${memberId}` : ''}`, isEnrolmentPage),
);
export const loadOrder = cache(async (id: string): Promise<ApiResult<Order>> => (isUuid(id) ? serverGet(`orders/${id}`, isOrder) : missing));
export const loadBooking = cache(async (id: string): Promise<ApiResult<CourtBooking>> => (isUuid(id) ? serverGet(`court-booking/bookings/${id}`, isBooking) : missing));
export const loadLesson = cache(async (id: string): Promise<ApiResult<LessonBooking>> => (isUuid(id) ? serverGet(`coaching/lesson-bookings/${id}`, isLessonBooking) : missing));
export const loadPackages = cache(async (memberId: string): Promise<ApiResult<MemberPackages>> =>
  isUuid(memberId) ? serverGet(`packages/members/${memberId}/balances`, isMemberPackages) : missing,
);
export const loadVenueReviews = cache(async (locationId: string): Promise<ApiResult<ReviewList>> =>
  serverGet(`reviews/targets/venue_location/${locationId}?limit=5`, isReviewList, { auth: false }),
);
export const loadVenueRating = cache(async (locationId: string): Promise<ApiResult<ReviewSummary>> =>
  serverGet(`reviews/targets/venue_location/${locationId}/summary`, isReviewSummary, { auth: false }),
);
