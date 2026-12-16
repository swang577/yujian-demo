import { z } from 'zod';

const occurredAt = z.iso.datetime();

export const featureFlagChangedSchema = z
  .object({
    key: z.string().min(1),
    enabled: z.boolean(),
    updatedBy: z.string().min(1),
    occurredAt,
  })
  .strict();

export const moduleRegistryUpdatedSchema = z
  .object({
    enabledModuleIds: z.array(z.string()),
    added: z.array(z.string()),
    removed: z.array(z.string()),
    occurredAt,
  })
  .strict();

export const userCreatedSchema = z.object({ userId: z.uuid(), occurredAt }).strict();

export const loginSuccessSchema = z
  .object({
    userId: z.uuid(),
    sessionId: z.uuid(),
    platform: z.string().min(1),
    occurredAt,
  })
  .strict();

export const loginFailedSchema = z
  .object({
    phoneHash: z.string().length(64),
    reason: z.string().min(1),
    occurredAt,
  })
  .strict();

export const sessionRevokedSchema = z
  .object({
    userId: z.uuid(),
    sessionId: z.uuid(),
    occurredAt,
  })
  .strict();

export const userRolesChangedSchema = z
  .object({
    userId: z.uuid(),
    roles: z.array(z.string()),
    changedBy: z.string().min(1),
    occurredAt,
  })
  .strict();

export const accountDeletionScheduledSchema = z
  .object({
    userId: z.uuid(),
    executeAt: occurredAt,
    occurredAt,
  })
  .strict();

export const accountDeletedSchema = z.object({ userId: z.uuid(), occurredAt }).strict();

export const memberCreatedSchema = z
  .object({
    memberId: z.uuid(),
    householdId: z.uuid(),
    who: z.string().min(1),
    ownerUserId: z.uuid(),
    occurredAt,
  })
  .strict();

export const memberActivatedSchema = z.object({ memberId: z.uuid(), occurredAt }).strict();

const factSource = z.enum(['store_measured', 'guardian_entered', 'device_sync', 'coach_measured', 'booking_history']);

export const bodyFactUpdatedSchema = z
  .object({
    memberId: z.uuid(),
    fact: z.enum(['height', 'weight', 'foot']),
    value: z.number(),
    source: factSource,
  })
  .strict();

export const sportProfileUpdatedSchema = z.object({ memberId: z.uuid(), sportId: z.string().min(1) }).strict();

export const coachGrantCreatedSchema = z
  .object({
    grantId: z.uuid(),
    memberId: z.uuid(),
    coachAccountId: z.uuid(),
    sportId: z.string().min(1),
    tenantId: z.uuid(),
    expiresAt: occurredAt,
  })
  .strict();

export const coachGrantRevokedSchema = z.object({ grantId: z.uuid(), occurredAt }).strict();

export const sportsSchemaUpdatedSchema = z
  .object({
    sportId: z.string().min(1),
    schemaVersion: z.string().min(1),
    occurredAt,
  })
  .strict();

export const sportsOpenStatusChangedSchema = z
  .object({
    sportId: z.string().min(1),
    open: z.boolean(),
    notifyWaitlist: z.boolean(),
  })
  .strict();

export const sportsNotifyRequestedSchema = z
  .object({
    sportId: z.string().min(1),
    accountId: z.uuid().nullable(),
    occurredAt,
  })
  .strict();

export const sportsWaitlistNotifiedSchema = z
  .object({
    sportId: z.string().min(1),
    accountIds: z.array(z.uuid()),
    channels: z.array(z.enum(['push', 'inbox'])).min(1),
  })
  .strict();

export const staffInviteAcceptedSchema = z
  .object({
    userId: z.uuid(),
    tenantId: z.uuid(),
    tenantRole: z.string().min(1),
    occurredAt,
  })
  .strict();

const merchantType = z.enum(['club', 'venue', 'store', 'organizer']);
const staffRole = z.enum(['owner', 'manager', 'front_desk', 'coach']);

export const tenantCreatedSchema = z
  .object({
    tenantId: z.uuid(),
    type: merchantType,
    createdByUserId: z.uuid(),
    occurredAt,
  })
  .strict();

export const tenantOnboardingSubmittedSchema = z
  .object({
    tenantId: z.uuid(),
    submittedAt: occurredAt,
    occurredAt,
  })
  .strict();

export const tenantVerifiedSchema = z
  .object({
    tenantId: z.uuid(),
    verifiedAt: occurredAt,
    adminUserId: z.uuid(),
    occurredAt,
  })
  .strict();

export const tenantSuspendedSchema = z
  .object({
    tenantId: z.uuid(),
    reason: z.string().min(1),
    occurredAt,
  })
  .strict();

export const tenantStaffInvitedSchema = z
  .object({
    tenantId: z.uuid(),
    phone: z.string().min(1),
    role: staffRole,
    recipientUserId: z.uuid().nullable(),
    occurredAt,
  })
  .strict();

export const tenantStaffJoinedSchema = z
  .object({
    tenantId: z.uuid(),
    userId: z.uuid(),
    role: staffRole,
    occurredAt,
  })
  .strict();

export const tenantStaffRoleChangedSchema = z
  .object({
    tenantId: z.uuid(),
    userId: z.uuid(),
    oldRole: staffRole,
    newRole: staffRole,
    occurredAt,
  })
  .strict();

export const tenantVerificationCompletedSchema = z
  .object({
    tenantId: z.uuid(),
    outcome: z.enum(['verified', 'suspended', 'rejected']),
    adminUserId: z.uuid(),
    reason: z.string().min(1).optional(),
    occurredAt,
  })
  .strict()
  .refine((value) => value.outcome === 'verified' || Boolean(value.reason?.trim()));

export const adminPiiRevealedSchema = z
  .object({
    adminUserId: z.uuid(),
    targetType: z.string().min(1),
    targetId: z.string().min(1),
    field: z.string().min(1),
    occurredAt,
  })
  .strict();

export const documentPublishedSchema = z
  .object({
    documentId: z.string().min(1),
    version: z.string().min(1),
    materialChange: z.boolean(),
    effectiveAt: occurredAt,
  })
  .strict();

export const consentRecordedSchema = z
  .object({
    userId: z.uuid(),
    memberId: z.uuid().nullable(),
    documentId: z.string().min(1),
    version: z.string().min(1),
    action: z.enum(['accept', 'withdraw']),
  })
  .strict();

export const guardianChildGrantedSchema = z
  .object({
    guardianUserId: z.uuid(),
    childMemberId: z.uuid(),
    occurredAt,
  })
  .strict();

export const consentWithdrawnSchema = z
  .object({
    userId: z.uuid(),
    memberId: z.uuid().nullable(),
    category: z.string().min(1),
  })
  .strict();

export const dsrCompletedSchema = z.object({ requestId: z.uuid(), userId: z.uuid() }).strict();

const mediaPurpose = z.enum(['avatar', 'post', 'gear', 'venue', 'id_document']);

export const mediaAssetCreatedSchema = z
  .object({
    assetId: z.uuid(),
    ownerType: z.string().min(1),
    ownerId: z.uuid(),
    purpose: mediaPurpose,
    occurredAt,
  })
  .strict();

export const mediaAssetReadySchema = z
  .object({
    assetId: z.uuid(),
    purpose: mediaPurpose,
    occurredAt,
  })
  .strict();

export const mediaAssetRejectedSchema = mediaAssetReadySchema;

export const mediaAssetDeletedSchema = z
  .object({
    assetId: z.uuid(),
    ownerType: z.string().min(1),
    ownerId: z.uuid(),
    purgeAt: occurredAt,
    occurredAt,
  })
  .strict();

export const mediaRevealRequestedSchema = z
  .object({
    assetId: z.uuid(),
    adminUserId: z.uuid(),
    justification: z.string().min(1),
    occurredAt,
  })
  .strict();

const notificationChannel = z.enum(['push', 'sms']);

export const notificationSentSchema = z
  .object({
    userId: z.uuid(),
    inboxMessageId: z.uuid(),
    templateKey: z.string().min(1),
    category: z.string().min(1),
    occurredAt,
  })
  .strict();

export const notificationDeliveredSchema = z
  .object({
    userId: z.uuid(),
    inboxMessageId: z.uuid(),
    channel: notificationChannel,
    occurredAt,
  })
  .strict();

const orderLineEventSchema = z
  .object({
    lineId: z.uuid(),
    lineType: z.string().min(1),
    refType: z.string().min(1).nullable(),
    refId: z.string().min(1).nullable(),
    memberId: z.uuid().nullable(),
    quantity: z.number().int().positive(),
    amountFen: z.number().int().nonnegative(),
    metadata: z.record(z.string(), z.json()),
  })
  .strict();

export const orderCreatedSchema = z
  .object({
    orderId: z.uuid(),
    buyerUserId: z.uuid().nullable(),
    totalFen: z.number().int().nonnegative(),
    lines: z.array(orderLineEventSchema),
    occurredAt,
  })
  .strict();

export const orderPaidSchema = z
  .object({
    orderId: z.uuid(),
    buyerUserId: z.uuid().nullable(),
    paidAt: occurredAt,
    provider: z.enum(['mock', 'wechatpay', 'alipay', 'offline']),
    providerTransactionId: z.string().min(1),
    lines: z.array(orderLineEventSchema),
    occurredAt,
  })
  .strict();

export const orderCancelledSchema = z
  .object({
    orderId: z.uuid(),
    reason: z.enum(['payment_timeout', 'user_cancelled']),
    occurredAt,
  })
  .strict();

export const orderRefundedSchema = z
  .object({
    orderId: z.uuid(),
    refundId: z.uuid(),
    amountFen: z.number().int().positive(),
    partial: z.boolean(),
    /** `admin`: the platform's own refund, not one a module asked for. */
    source: z.enum(['admin', 'module']).optional(),
    lines: z.array(z.object({ lineType: z.string(), refId: z.string().nullable(), amountFen: z.number().int().positive() }).strict()).optional(),
    occurredAt,
  })
  .strict();

export const notificationFailedSchema = z
  .object({
    userId: z.uuid(),
    inboxMessageId: z.uuid(),
    channel: notificationChannel,
    errorCode: z.string().min(1),
    occurredAt,
  })
  .strict();
