/** Stringing shapes (contracts/openapi.json, /v1/stringing). Money is server integer fen. */
export type StringVenue = { locationId: string; locationName: string; labourFeeFen: number; turnaroundHours: number; dropOffDays: number; collectDays: number; note: string | null; suspended: boolean };
export type StringOption = { id: string; brand: string; name: string; priceFen: number; tensionMinLbs: number; tensionMaxLbs: number; active: boolean };
export type VenueDetail = StringVenue & { strings: StringOption[] };
export type StringingStatus = 'awaiting_payment' | 'paid' | 'received' | 'stringing' | 'ready' | 'collected' | 'abandoned' | 'cancelling' | 'cancelled';
export type StringingOrder = {
  id: string;
  orderId: string | null;
  status: StringingStatus;
  locationName: string;
  stringName: string;
  racketDescription: string;
  tensionLbs: number;
  totalFen: number;
  refundedFen: number;
  refundPendingFen: number;
  payMethod: 'online' | 'member_card';
  pickupCode: string | null;
  workStarted: boolean;
  dropOffBy: string | null;
  dueAt: string | null;
  collectBy: string | null;
  createdAt: string;
};

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null;
export const isVenues = (v: unknown): v is { items: StringVenue[] } => isObj(v) && Array.isArray(v.items);
export const isVenueDetail = (v: unknown): v is VenueDetail => isObj(v) && Array.isArray(v.strings);
export const isJob = (v: unknown): v is StringingOrder => isObj(v) && typeof v.id === 'string' && typeof v.status === 'string' && Number.isInteger(v.totalFen);
export const isJobs = (v: unknown): v is { items: StringingOrder[] } => isObj(v) && Array.isArray(v.items) && v.items.every(isJob);
