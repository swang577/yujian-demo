export const FRONT_DESK_OFFLINE_CAP_FEN = 200_000;
export const LOOKUP_PER_HOUR = 60;

export function offlinePaymentNeedsApproval(role: string, amountFen: number): boolean {
  return role === 'front_desk' && amountFen > FRONT_DESK_OFFLINE_CAP_FEN;
}
