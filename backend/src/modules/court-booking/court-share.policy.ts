export const SHARE_LINE_TYPE = 'court_share';
export const TRANSFER_LINE_TYPE = 'court_transfer';
export const MAX_PARTY_SIZE = 16;
export const ADULT_AGE = 18;

/** Every joiner pays the same whole-fen share; the remainder stays with the organiser, so returns can never exceed the price. */
export function shareFen(paidFen: number, partySize: number): number {
  return Math.floor(paidFen / partySize);
}
