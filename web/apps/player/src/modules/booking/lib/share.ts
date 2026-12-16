/** Court sharing and booking transfer (court-share spec). */
export type OpenPlace = { bookingId: string; locationName: string; resourceName: string; startAt: string; endAt: string; freeCancelUntil: string; shareFen: number; placesLeft: number };
export type Listing = Omit<OpenPlace, 'shareFen' | 'placesLeft'> & { priceFen: number; originalFen: number };
export type Share = {
  id: string;
  kind: 'share' | 'transfer';
  status: string;
  amountFen: number;
  payMethod: 'online' | 'member_card';
  expiresAt: string | null;
  orderId: string | null;
  orderLine: { type: string; refId: string } | null;
  booking: { bookingId: string; locationName: string; resourceName: string; startAt: string; endAt: string; freeCancelUntil: string; status: string };
};
export type Sharing = {
  sharing: { open: boolean; partySize: number | null; places: number | null; shareFen: number | null; taken: number; returnedFen: number; awaitingReturnFen: number };
  listing: { priceFen: number } | null;
  transferredAt: string | null;
};

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null;
export const isShare = (v: unknown): v is Share => isObj(v) && typeof v.id === 'string' && typeof v.status === 'string' && isObj(v.booking);
export const isShares = (v: unknown): v is { shares: Share[] } => isObj(v) && Array.isArray(v.shares) && v.shares.every(isShare);
export const isSharing = (v: unknown): v is Sharing => isObj(v) && isObj(v.sharing) && 'listing' in v;
export const isOpenPlaces = (v: unknown): v is { bookings: OpenPlace[] } => isObj(v) && Array.isArray(v.bookings);
export const isListings = (v: unknown): v is { bookings: Listing[] } => isObj(v) && Array.isArray(v.bookings);
