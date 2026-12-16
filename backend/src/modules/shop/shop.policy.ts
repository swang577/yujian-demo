export const MAX_CART_LINES = 19;
export const MAX_LINE_QUANTITY = 10;
export const MAX_ADDRESSES = 10;
export const ADULT_AGE = 18;
export const RETURN_WINDOW_DAYS = 7;
export const AUTO_DELIVER_DAYS = 15;

export const ITEM_LINE = 'shop_item';
export const SHIPPING_LINE = 'shop_shipping';

export type FulfilmentMethod = 'shipping' | 'pickup';

export const FULFILMENT_STATUSES = [
  'awaiting_payment',
  'paid',
  'picking',
  'shipped',
  'delivered',
  'ready_for_pickup',
  'collected',
  'cancelling',
  'cancelled',
] as const;
export type FulfilmentStatus = (typeof FULFILMENT_STATUSES)[number];

export const RETURN_STATUSES = ['requested', 'received', 'refunding', 'refunded', 'exchanged', 'rejected', 'cancelled'] as const;

/** Nothing has left the shelf yet, so the order can still be called off. */
export function cancellable(status: FulfilmentStatus): boolean {
  return status === 'awaiting_payment' || status === 'paid' || status === 'picking' || status === 'ready_for_pickup';
}

export function returnable(status: FulfilmentStatus): boolean {
  return status === 'shipped' || status === 'delivered' || status === 'collected';
}

export function shippingFee(
  method: FulfilmentMethod,
  goodsFen: number,
  settings: { shippingFeeFen: number; freeShippingThresholdFen: number },
): number {
  if (method === 'pickup') return 0;
  return goodsFen >= settings.freeShippingThresholdFen ? 0 : settings.shippingFeeFen;
}

/** The last instant of the 7th Asia/Shanghai day after the day the goods arrived. */
export function returnDeadline(completedAt: Date): Date {
  const offset = 8 * 60 * 60 * 1000;
  const day = 24 * 60 * 60 * 1000;
  const arrived = Math.floor((completedAt.getTime() + offset) / day);
  return new Date((arrived + RETURN_WINDOW_DAYS + 1) * day - offset - 1);
}
