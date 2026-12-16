import { createZodDto } from 'nestjs-zod';
import { z } from 'zod';
import { FULFILMENT_STATUSES, MAX_LINE_QUANTITY, RETURN_STATUSES } from './shop.policy';

const fen = z.number().int().min(0).max(100_000_000);
const method = z.enum(['shipping', 'pickup']);
const text = (max: number) => z.string().trim().min(1).max(max);
const mobile = z.string().regex(/^\+861\d{10}$/);

export const settingsSchema = z.object({ shippingFeeFen: fen, freeShippingThresholdFen: fen }).strict();

export const locationSchema = z
  .object({
    kind: z.enum(['warehouse', 'pickup']),
    name: text(80),
    tenantLocationId: z.uuid().optional(),
    contactName: text(40),
    contactPhone: mobile,
    province: text(20).optional(),
    city: text(20).optional(),
    district: text(20).optional(),
    addressLine: text(200).optional(),
    priority: z.number().int().min(0).max(1000).optional(),
  })
  .strict();

export const locationPatchSchema = z
  .object({ name: text(80), contactName: text(40), contactPhone: mobile, priority: z.number().int().min(0).max(1000), active: z.boolean() })
  .partial()
  .strict();

export const listingCreateSchema = z.object({ variantId: z.uuid(), priceFen: fen.min(1) }).strict();
export const listingPatchSchema = z.object({ priceFen: fen.min(1) }).strict();

const stockRef = { locationId: z.uuid(), variantId: z.uuid() };
export const receiptSchema = z.object({ ...stockRef, quantity: z.number().int().min(1).max(100_000), note: text(200).optional() }).strict();
export const adjustmentSchema = z
  .object({
    ...stockRef,
    delta: z
      .number()
      .int()
      .min(-100_000)
      .max(100_000)
      .refine((value) => value !== 0),
    note: text(200),
  })
  .strict();
export const transferSchema = z
  .object({
    variantId: z.uuid(),
    fromLocationId: z.uuid(),
    toLocationId: z.uuid(),
    quantity: z.number().int().min(1).max(100_000),
    note: text(200).optional(),
  })
  .strict();

export const addressSchema = z
  .object({
    recipientName: text(40),
    phone: mobile,
    province: text(20),
    city: text(20),
    district: text(20),
    detail: text(120),
    postalCode: z.string().regex(/^\d{6}$/).optional(),
    isDefault: z.boolean().optional(),
  })
  .strict();

export const cartItemSchema = z.object({ quantity: z.number().int().min(1).max(MAX_LINE_QUANTITY) }).strict();

export const checkoutPreviewSchema = z
  .object({
    method,
    addressId: z.uuid().optional(),
    pickupLocationId: z.uuid().optional(),
  })
  .strict()
  .refine((value) => (value.method === 'shipping' ? !!value.addressId && !value.pickupLocationId : !!value.pickupLocationId && !value.addressId));

export const checkoutSchema = checkoutPreviewSchema.safeExtend({
  expectedTotalFen: z.number().int().min(0),
});
export class CheckoutPreviewDto extends createZodDto(checkoutPreviewSchema) {}
export type CheckoutPreviewInput = z.infer<typeof checkoutPreviewSchema>;

export const returnSchema = z
  .object({
    kind: z.enum(['return', 'exchange']),
    reason: z.string().trim().max(500).optional(),
    items: z
      .array(
        z
          .object({
            itemId: z.uuid(),
            quantity: z.number().int().min(1).max(MAX_LINE_QUANTITY),
            exchangeListingId: z.uuid().optional(),
          })
          .strict(),
      )
      .min(1)
      .max(19)
      .refine((items) => new Set(items.map((item) => item.itemId)).size === items.length),
  })
  .strict();

export const collectSchema = z.object({ pickupCode: z.string().min(1).max(16) }).strict();

export const inspectSchema = z
  .object({
    /** `refund` turns an exchange that cannot be served into a return. */
    outcome: z.enum(['accept', 'refund', 'reject']),
    restock: z.boolean().optional(),
    /** Defective or wrong item: a refunded return also gives back the outbound shipping fee. */
    platformFault: z.boolean().optional(),
    rejectReason: text(500).optional(),
  })
  .strict();

export const listingViewSchema = z
  .object({
    id: z.uuid(),
    productId: z.uuid(),
    variantId: z.uuid(),
    sportId: z.string(),
    categoryCode: z.string(),
    brandNameZh: z.string(),
    brandNameEn: z.string(),
    nameZh: z.string(),
    nameEn: z.string(),
    summaryZh: z.string(),
    summaryEn: z.string(),
    sku: z.string(),
    sizeLabel: z.string().nullable(),
    handedness: z.string(),
    priceFen: z.number().int(),
    msrpFen: z.number().int(),
    inStock: z.boolean(),
    mediaAssetIds: z.array(z.uuid()),
  })
  .strict();
export const listingDetailSchema = listingViewSchema.extend({ pickupLocationIds: z.array(z.uuid()) });
export const listingListSchema = z.object({ items: z.array(listingViewSchema), nextCursor: z.string().nullable() }).strict();

export const adminListingSchema = z
  .object({
    id: z.uuid(),
    variantId: z.uuid(),
    productId: z.uuid(),
    priceFen: z.number().int(),
    status: z.enum(['draft', 'published', 'unpublished']),
  })
  .strict();

export const locationViewSchema = z
  .object({
    id: z.uuid(),
    kind: z.enum(['warehouse', 'pickup']),
    name: z.string(),
    tenantLocationId: z.uuid().nullable(),
    province: z.string(),
    city: z.string(),
    district: z.string(),
    addressLine: z.string(),
  })
  .strict();

export const stockViewSchema = z
  .object({ locationId: z.uuid(), variantId: z.uuid(), onHand: z.number().int(), reserved: z.number().int() })
  .strict();

export const addressViewSchema = addressSchema.extend({ id: z.uuid(), isDefault: z.boolean() });

export const cartViewSchema = z
  .object({
    items: z.array(
      z
        .object({
          listingId: z.uuid(),
          quantity: z.number().int(),
          nameZh: z.string(),
          nameEn: z.string(),
          sizeLabel: z.string().nullable(),
          unitPriceFen: z.number().int(),
          available: z.boolean(),
        })
        .strict(),
    ),
    goodsFen: z.number().int(),
  })
  .strict();

export const previewSchema = z
  .object({ goodsFen: z.number().int(), shippingFeeFen: z.number().int(), payableFen: z.number().int() })
  .strict();

export const shopOrderSchema = z
  .object({
    id: z.uuid(),
    orderId: z.uuid(),
    orderNo: z.string(),
    kind: z.enum(['sale', 'exchange']),
    method,
    status: z.enum(FULFILMENT_STATUSES),
    locationId: z.uuid(),
    goodsFen: z.number().int(),
    shippingFeeFen: z.number().int(),
    carrier: z.string().nullable(),
    trackingNo: z.string().nullable(),
    pickupCode: z.string().nullable(),
    items: z.array(
      z
        .object({
          id: z.uuid(),
          listingId: z.uuid(),
          productId: z.uuid(),
          variantId: z.uuid(),
          title: z.string(),
          subtitle: z.string(),
          quantity: z.number().int(),
          unitPriceFen: z.number().int(),
        })
        .strict(),
    ),
    createdAt: z.iso.datetime(),
    payBy: z.iso.datetime().nullable(),
    shippedAt: z.iso.datetime().nullable(),
    readyAt: z.iso.datetime().nullable(),
    completedAt: z.iso.datetime().nullable(),
    returnDeadline: z.iso.datetime().nullable(),
  })
  .strict();
export const shopOrderListSchema = z.object({ items: z.array(shopOrderSchema), nextCursor: z.string().nullable() }).strict();
export const adminShopOrderSchema = shopOrderSchema.extend({
  buyerUserId: z.uuid(),
  address: addressSchema.omit({ isDefault: true }).nullable(),
});

export const returnViewSchema = z
  .object({
    id: z.uuid(),
    shopOrderId: z.uuid(),
    orderId: z.uuid(),
    kind: z.enum(['return', 'exchange']),
    status: z.enum(RETURN_STATUSES),
    reason: z.string(),
    rejectReason: z.string().nullable(),
    replacementShopOrderId: z.uuid().nullable(),
    refundFen: z.number().int(),
    platformFault: z.boolean(),
    shippingRefundFen: z.number().int(),
    items: z.array(z.object({ itemId: z.uuid(), quantity: z.number().int(), exchangeListingId: z.uuid().nullable() }).strict()),
    createdAt: z.iso.datetime(),
  })
  .strict();

export class SettingsDto extends createZodDto(settingsSchema) {}
export class LocationDto extends createZodDto(locationSchema) {}
export class LocationPatchDto extends createZodDto(locationPatchSchema) {}
export class ListingCreateDto extends createZodDto(listingCreateSchema) {}
export class ListingPatchDto extends createZodDto(listingPatchSchema) {}
export class ReceiptDto extends createZodDto(receiptSchema) {}
export class AdjustmentDto extends createZodDto(adjustmentSchema) {}
export class TransferDto extends createZodDto(transferSchema) {}
export class AddressDto extends createZodDto(addressSchema) {}
export class CartItemDto extends createZodDto(cartItemSchema) {}
export class CheckoutDto extends createZodDto(checkoutSchema) {}
export class ReturnDto extends createZodDto(returnSchema) {}
export class CollectDto extends createZodDto(collectSchema) {}
export class InspectDto extends createZodDto(inspectSchema) {}

export type CheckoutInput = z.infer<typeof checkoutSchema>;
export type AddressInput = z.infer<typeof addressSchema>;
export type AddressView = z.infer<typeof addressViewSchema>;
export type LocationInput = z.infer<typeof locationSchema>;
export type ReturnInput = z.infer<typeof returnSchema>;
export type InspectInput = z.infer<typeof inspectSchema>;
export type ShopOrderView = z.infer<typeof shopOrderSchema>;
export type ReturnView = z.infer<typeof returnViewSchema>;
