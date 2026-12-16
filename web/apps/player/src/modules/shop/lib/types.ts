/** Shop shapes (contracts/openapi.json, /v1/shop). Money is server integer fen. */
export type ShopListing = {
  id: string;
  productId: string;
  categoryCode: string;
  summaryZh: string;
  summaryEn: string;
  sku: string;
  variantId: string;
  nameZh: string;
  nameEn: string;
  brandNameZh: string;
  brandNameEn: string;
  sizeLabel: string | null;
  priceFen: number;
  msrpFen: number;
  inStock: boolean;
  sportId: string;
};
export type Cart = { goodsFen: number; items: { listingId: string; nameZh: string; nameEn: string; sizeLabel: string | null; unitPriceFen: number; quantity: number; available: boolean }[] };
export type Address = { id: string; recipientName: string; phone: string; province: string; city: string; district: string; detail: string; postalCode?: string; isDefault: boolean };
export type PickupPoint = { id: string; name: string; province: string; city: string; district: string; addressLine: string };
export type Preview = { goodsFen: number; shippingFeeFen: number; payableFen: number };
export type ShopStatus = 'awaiting_payment' | 'paid' | 'picking' | 'shipped' | 'delivered' | 'ready_for_pickup' | 'collected' | 'cancelling' | 'cancelled';
export type ShopOrder = {
  id: string;
  orderId: string;
  orderNo: string;
  locationId: string;
  kind: 'sale' | 'exchange';
  method: 'shipping' | 'pickup';
  status: ShopStatus;
  goodsFen: number;
  shippingFeeFen: number;
  carrier: string | null;
  trackingNo: string | null;
  pickupCode: string | null;
  returnDeadline: string | null;
  createdAt: string;
  items: { id: string; listingId: string; productId: string; title: string; subtitle: string; quantity: number; unitPriceFen: number }[];
};
export type ShopReturn = {
  id: string;
  shopOrderId: string;
  kind: 'return' | 'exchange';
  status: 'requested' | 'received' | 'refunding' | 'refunded' | 'exchanged' | 'rejected' | 'cancelled';
  refundFen: number;
  shippingRefundFen: number;
  rejectReason: string | null;
  items: { itemId: string; quantity: number; exchangeListingId: string | null }[];
  replacementShopOrderId: string | null;
  createdAt: string;
};

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null;
const list = <T>(v: unknown): v is { items: T[] } => isObj(v) && Array.isArray(v.items);
export const isListings = (v: unknown): v is { items: ShopListing[]; nextCursor: string | null } =>
  list(v) && v.items.every(i => isObj(i) && typeof i.id === 'string' && typeof i.productId === 'string' &&
    typeof i.nameZh === 'string' && typeof i.categoryCode === 'string' && typeof i.inStock === 'boolean' && Number.isInteger(i.priceFen));
export const isCart = (v: unknown): v is Cart => list(v) && Number.isInteger((v as unknown as Cart).goodsFen);
export const isAddresses = (v: unknown): v is { items: Address[] } => list(v);
export const isAddress = (v: unknown): v is Address => isObj(v) && typeof v.id === 'string' && typeof v.recipientName === 'string';
export const isPickupPoints = (v: unknown): v is { items: PickupPoint[] } => list(v);
export const isPreview = (v: unknown): v is Preview => isObj(v) && Number.isInteger(v.payableFen);
export const isShopOrder = (v: unknown): v is ShopOrder => isObj(v) && typeof v.id === 'string' && typeof v.status === 'string' && Array.isArray(v.items);
export const isShopOrders = (v: unknown): v is { items: ShopOrder[]; nextCursor: string | null } => list(v);
export const isReturns = (v: unknown): v is { items: ShopReturn[] } => list(v) && v.items.every(isReturn);
export const isReturn = (v: unknown): v is ShopReturn =>
  isObj(v) && typeof v.id === 'string' && typeof v.status === 'string' && Number.isInteger(v.refundFen) &&
  Array.isArray(v.items) && v.items.every(i => isObj(i) && typeof i.itemId === 'string' && Number.isInteger(i.quantity));

export const isPickupStock = (v: unknown): v is { pickupLocationIds: string[] } =>
  isObj(v) && Array.isArray(v.pickupLocationIds) && v.pickupLocationIds.every(id => typeof id === 'string');
