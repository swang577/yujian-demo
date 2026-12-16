import { Injectable } from '@nestjs/common';
import type { Pool, PoolClient } from 'pg';
import type { TenantContext } from '../tenancy/tenancy.types';

export interface DisplayStatus {
  key: string;
  zh: string;
  en: string;
}

export interface CheckoutPriceInput {
  buyerUserId: string | null;
  tenantId?: string;
  sportId?: string;
  type: string;
  refId: string | null;
  quantity: number;
}

export interface CheckoutPricedLine {
  unitPriceFen: number;
  title: string;
  subtitle: string;
  displayStatus: DisplayStatus;
  autoFulfill: boolean;
  holdTtlSeconds?: number;
  refType: string | null;
  refId: string | null;
  memberId: string | null;
  metadata: Record<string, unknown>;
}

export interface CheckoutHoldContext {
  orderId: string;
  expiresAt: string;
  /** What this line charges, so a provider can refuse to hold for a different amount. */
  amountFen: number;
}

export interface CheckoutLineProvider {
  readonly type: string;
  readonly moduleId?: string;
  /** The line must be the only one on its order. */
  readonly soleLine?: boolean;
  /** Only the owning module builds orders with this line; `POST /v1/orders` refuses it. */
  readonly moduleCheckoutOnly?: boolean;
  priceLine(input: CheckoutPriceInput): Promise<CheckoutPricedLine>;
  hold(refId: string, context?: CheckoutHoldContext): Promise<void>;
  confirm(refId: string, orderId: string): Promise<void>;
  /** `context.orderId` is the order that is giving the hold up. */
  release(refId: string, context?: { orderId: string }): Promise<void>;
  refundPolicy(orderLine: {
    lineType: string;
    refId: string | null;
    amountFen: number;
    refundedFen: number;
    metadata: Record<string, unknown>;
  }): Promise<{ refundable: boolean; maxFen?: number }>;
  /**
   * Asked before a platform admin refunds this line outside the module's own flows. A returned error code refuses it,
   * because the money would go back while the goods or the work still went ahead.
   */
  adminRefundBlock?(line: {
    orderId: string;
    refId: string | null;
    /** What would be left on this line, and on the whole order, after the refund. */
    lineLeftFen: number;
    orderLeftFen: number;
  }): Promise<string | null>;
  onFulfillmentEvent?(event: { name: string; payload: Record<string, unknown> }): Promise<void>;
}

/** Finishes a module's own bookkeeping once the refunds it was waiting for have gone out. */
export interface RefundFollowUp {
  readonly id: string;
  run(): Promise<void>;
}

export interface ReviewTarget {
  type: string;
  id: string;
  title: string;
  sportId?: string;
  categoryCode?: string;
  thumbnailAssetId?: string;
}

export interface ReviewTargetProvider {
  readonly targetType: string;
  resolve(id: string): Promise<ReviewTarget | null>;
  canVerifyPurchase?(userId: string, targetId: string, orderId: string): Promise<boolean>;
  canVerifyBooking?(userId: string, targetId: string, bookingId: string): Promise<boolean>;
}

export interface AdvisorToolContext {
  accountId: string;
  sessionId: string;
  activeMemberId: string | null;
  sportId: string | null;
}

export interface AdvisorTool {
  name: string;
  description: string;
  descriptionZh: string;
  inputSchema: Record<string, unknown>;
  execute(context: AdvisorToolContext, args: Record<string, unknown>): Promise<unknown>;
}

export interface AdvisorToolProvider {
  tools(): Promise<AdvisorTool[]>;
}

export interface ReminderRule {
  id: string;
  description: string;
}

export interface ReminderRuleProvider {
  rules(): Promise<ReminderRule[]>;
}

export interface HomeTile {
  id: string;
  title: string;
}

export interface HomeTileProvider {
  id: string;
  tiles(): Promise<HomeTile[]>;
}

export interface ProfileSection {
  id: string;
  title: string;
}

export interface ProfileSectionProvider {
  id: string;
  sections(): Promise<ProfileSection[]>;
}

export interface LinkTarget {
  titleZh: string;
  titleEn: string;
  sportId?: string;
  thumbnailAssetId?: string;
  deepLink: string;
}

export interface LinkTargetProvider {
  types(): string[];
  resolve(type: string, id: string): Promise<LinkTarget | null>;
}

export interface DataExportProvider {
  moduleId: string;
  exportForUser(userId: string): Promise<Record<string, unknown>>;
}

export interface CapabilitySportsProvider {
  id: string;
  sports(): Promise<{ id: string; open: boolean }[]>;
}

export interface NotificationTemplateDefinition {
  templateKey: string;
  moduleId: string;
  category: string;
  critical: boolean;
  titleZh: string;
  titleEn: string;
  bodyZh: string;
  bodyEn: string;
  deepLinkSchema?: string;
  paramKeys: readonly string[];
  /** `transactional` SMS ignores preferences; `default_on` sends unless the user saved SMS off. */
  sms?: 'transactional' | 'default_on';
  /** The only variables put in the SMS. Omitted: the whole payload. */
  smsParamKeys?: readonly string[];
  /** Counted against its own daily cap instead of the user's. */
  smsQuota?: 'merchant_alert';
}

export type BookingNoticeRefType = 'court_booking' | 'lesson_booking' | 'class_enrollment';

/** What a message about one booking needs, read from the module that owns it. */
export interface BookingNoticeSubject {
  refType: BookingNoticeRefType;
  refId: string;
  tenantId: string;
  /** The account that booked. Null for desk guests and for members enrolled without one. */
  userId: string | null;
  /** The person who attends, when the booking names one. */
  memberId: string | null;
  locationName: string;
  itemName: string;
  startAt: Date;
  active: boolean;
  /** Booked by the customer rather than typed in by staff. */
  selfService: boolean;
  /** Bookings bought together (a term) share one confirmation. */
  groupId: string | null;
  /** The earliest start in the group, which is what a group message quotes. */
  groupStartAt?: Date;
}

export interface BookingNoticeSource {
  readonly refType: BookingNoticeRefType;
  find(db: Pool | PoolClient, refId: string): Promise<BookingNoticeSubject | null>;
  /** Active bookings starting after `from`, no later than `to`. */
  upcoming(from: Date, to: Date): Promise<BookingNoticeSubject[]>;
}

export interface NotificationTemplateProvider {
  readonly moduleId: string;
  templates(): readonly NotificationTemplateDefinition[];
}

export interface DeskHoldInput {
  buyerUserId: string | null;
  locationId?: string;
  coachProfileId?: string;
  lessonType?: string;
  slotIds: string[];
  memberId?: string;
}

export interface DeskHoldProvider {
  readonly lineType: 'court_booking' | 'lesson';
  createHold(input: DeskHoldInput): Promise<{ holdId: string }>;
}

/** Something sold over the counter that needs no slot. `prepare` returns the checkout reference and who it is billed to. */
export interface DeskSaleProvider {
  readonly lineType: 'package_purchase';
  prepare(input: { tenantId: string; productId: string; memberId: string }): Promise<{ refId: string; buyerUserId: string }>;
}

/** Makes an active coach membership bookable. Only `coaching` knows how. */
export interface CoachProvisioner {
  createCoach(
    actor: TenantContext,
    input: {
      staffMembershipId: string;
      sportId: string;
      credential: string;
      yearsExperience: number;
      hourlyRateFen: number;
      districtLabel: string;
    },
  ): Promise<Record<string, unknown>>;
}

export interface DeskCheckInProvider {
  readonly targetType: 'court_booking' | 'lesson_booking' | 'class_session';
  checkIn(actor: TenantContext, targetId: string, memberId?: string): Promise<Record<string, unknown>>;
}

/** A charge against a member's stored money at one merchant. Runs inside the caller's transaction. */
export interface StoredValueRef {
  tenantId: string;
  userId: string;
  refType: 'court_booking' | 'lesson_booking' | 'stringing_order';
  refId: string;
}

export interface StoredValueProvider {
  balanceFen(tenantId: string, userId: string): Promise<number>;
  charge(client: PoolClient, ref: StoredValueRef, amountFen: number): Promise<void>;
  /** A later price change on the same booking: positive takes more, negative gives back. */
  settle(client: PoolClient, ref: StoredValueRef, deltaFen: number): Promise<void>;
  /** Return everything still charged for the reference. Safe to repeat. */
  refundAll(client: PoolClient, ref: StoredValueRef): Promise<number>;
}

export interface PrepaidSessionRequest {
  tenantId: string;
  memberId: string;
  sportId: string;
  /** The package must still be valid when the lesson starts. */
  startsAt: Date;
  sessions: number;
}

export interface PrepaidSessionProvider {
  available(request: PrepaidSessionRequest): Promise<number>;
  debit(client: PoolClient, request: PrepaidSessionRequest & { bookingId: string }): Promise<void>;
  /** Put back the sessions debited for a booking. Safe to repeat. */
  restore(client: PoolClient, tenantId: string, bookingId: string): Promise<number>;
  assertCovers(client: PoolClient, tenantId: string, bookingId: string, startsAt: Date): Promise<void>;
}

export interface AttendedDay {
  locationId: string;
  localDate: string;
}

/** What booking rules need to know about one module's bookings. */
export interface NoShowCandidate {
  tenantId: string;
  locationId: string;
  userId: string;
  refType: 'court_booking' | 'lesson_booking';
  refId: string;
  endAt: Date;
}

export interface BookingUsageSource {
  readonly refType: 'court_booking' | 'lesson_booking';
  /** Live bookings (confirmed, checked in, or awaiting payment) for one account on one local play date. */
  countOnDay(input: { tenantId: string; locationId: string; userId: string; localDate: string; excludeId?: string }): Promise<number>;
  /** Location and local play date of every booking that was checked in, from `since`. */
  attendedDays(since: Date): Promise<AttendedDay[]>;
  /** Only bookings on an attended day: without any check-in there, a missing one says nothing about the member. */
  noShowCandidates(endedAfter: Date, endedBefore: Date, attended: readonly AttendedDay[]): Promise<NoShowCandidate[]>;
}

/** Runs inside the account deletion transaction, before identifying fields are cleared. */
export interface AccountClosureListener {
  onAccountClosing(client: PoolClient, account: { userId: string; displayName: string | null; phoneMasked: string | null }): Promise<void>;
}

export interface PhoneVerifiedListener {
  onPhoneVerified(userId: string, phoneHash: string): Promise<void>;
}

export interface GearCatalogProductRef {
  productId: string;
  sportId: string;
  categoryCode: string;
  family: string | null;
  slug: string;
  published: boolean;
}

export interface GearCatalogProductPort {
  findById(productId: string, client?: Pool | PoolClient): Promise<GearCatalogProductRef | null>;
  findBySlugs(slugs: readonly string[], client?: Pool | PoolClient): Promise<GearCatalogProductRef[]>;
}

/** A club's own students, for staff bulk signup. Only `classes` knows who they are. */
export interface ClubRosterProvider {
  students(tenantId: string): Promise<{ memberId: string }[]>;
}

/** Whether results were recorded for an event. Only `rankings` knows. */
export interface EventResultsProbe {
  hasResults(eventId: string): Promise<boolean>;
}

export interface DemoCatalogSeedHook {
  id: string;
  apply(client: PoolClient): Promise<void>;
}

@Injectable()
export class ExtensionRegistry {
  private readonly checkoutLines = new Map<string, CheckoutLineProvider>();
  private readonly reviewTargets = new Map<string, ReviewTargetProvider>();
  private readonly advisorTools: AdvisorToolProvider[] = [];
  private readonly reminderRules: ReminderRuleProvider[] = [];
  private readonly homeTiles: HomeTileProvider[] = [];
  private readonly profileSections: ProfileSectionProvider[] = [];
  private readonly linkTargets: LinkTargetProvider[] = [];
  private readonly dataExports: DataExportProvider[] = [];
  private readonly notificationTemplates: NotificationTemplateProvider[] = [];
  private readonly deskHolds = new Map<DeskHoldProvider['lineType'], DeskHoldProvider>();
  private readonly deskCheckIns = new Map<DeskCheckInProvider['targetType'], DeskCheckInProvider>();
  private readonly phoneVerified: PhoneVerifiedListener[] = [];
  private readonly accountClosure: AccountClosureListener[] = [];
  private readonly bookingUsage = new Map<BookingUsageSource['refType'], BookingUsageSource>();
  private readonly noticeSources = new Map<BookingNoticeRefType, BookingNoticeSource>();
  private storedValueProvider: StoredValueProvider | null = null;
  private deskSaleProvider: DeskSaleProvider | null = null;
  private coaches: CoachProvisioner | null = null;
  private prepaidProvider: PrepaidSessionProvider | null = null;
  private roster: ClubRosterProvider | null = null;
  private results: EventResultsProbe | null = null;
  private capabilitySports: CapabilitySportsProvider | null = null;
  private catalogProducts: GearCatalogProductPort | null = null;
  private readonly demoSeeds: DemoCatalogSeedHook[] = [];
  private readonly followUps = new Map<string, RefundFollowUp>();

  registerRefundFollowUp(followUp: RefundFollowUp): void {
    this.followUps.set(followUp.id, followUp);
  }

  refundFollowUps(): readonly RefundFollowUp[] {
    return [...this.followUps.values()];
  }

  registerDeskSale(provider: DeskSaleProvider): void {
    this.deskSaleProvider = provider;
  }

  deskSale(): DeskSaleProvider | null {
    return this.deskSaleProvider;
  }

  registerCoachProvisioner(provider: CoachProvisioner): void {
    this.coaches = provider;
  }

  coachProvisioner(): CoachProvisioner | null {
    return this.coaches;
  }

  registerCheckoutLine(provider: CheckoutLineProvider): void {
    this.checkoutLines.set(provider.type, provider);
  }

  checkoutLine(type: string): CheckoutLineProvider | undefined {
    return this.checkoutLines.get(type);
  }

  listCheckoutLineTypes(): string[] {
    return [...this.checkoutLines.keys()];
  }

  registerReviewTarget(provider: ReviewTargetProvider): void {
    this.reviewTargets.set(provider.targetType, provider);
  }

  reviewTarget(targetType: string): ReviewTargetProvider | undefined {
    return this.reviewTargets.get(targetType);
  }

  registerAdvisorTool(provider: AdvisorToolProvider): void {
    this.advisorTools.push(provider);
  }

  registerReminderRule(provider: ReminderRuleProvider): void {
    this.reminderRules.push(provider);
  }

  registerHomeTile(provider: HomeTileProvider): void {
    this.homeTiles.push(provider);
  }

  registerProfileSection(provider: ProfileSectionProvider): void {
    this.profileSections.push(provider);
  }

  registerLinkTarget(provider: LinkTargetProvider): void {
    this.linkTargets.push(provider);
  }

  registerClubRoster(provider: ClubRosterProvider): void {
    this.roster = provider;
  }

  clubRoster(): ClubRosterProvider | null {
    return this.roster;
  }

  registerEventResults(probe: EventResultsProbe): void {
    this.results = probe;
  }

  eventResults(): EventResultsProbe | null {
    return this.results;
  }

  registerCapabilitySports(provider: CapabilitySportsProvider): void {
    this.capabilitySports = provider;
  }

  async capabilitySportsList(): Promise<{ id: string; open: boolean }[] | null> {
    if (!this.capabilitySports) return null;
    return this.capabilitySports.sports();
  }

  registerBookingNotices(source: BookingNoticeSource): void {
    this.noticeSources.set(source.refType, source);
  }

  bookingNoticeSource(refType: BookingNoticeRefType): BookingNoticeSource | undefined {
    return this.noticeSources.get(refType);
  }

  bookingNoticeSources(): BookingNoticeSource[] {
    return [...this.noticeSources.values()];
  }

  registerNotificationTemplate(provider: NotificationTemplateProvider): void {
    const index = this.notificationTemplates.findIndex((item) => item.moduleId === provider.moduleId);
    if (index >= 0) this.notificationTemplates[index] = provider;
    else this.notificationTemplates.push(provider);
  }

  listNotificationTemplates(): readonly NotificationTemplateProvider[] {
    return this.notificationTemplates;
  }

  registerDataExport(provider: DataExportProvider): void {
    const index = this.dataExports.findIndex((item) => item.moduleId === provider.moduleId);
    if (index >= 0) this.dataExports[index] = provider;
    else this.dataExports.push(provider);
  }

  async listReviewTargets(id: string): Promise<ReviewTarget[]> {
    const targets: ReviewTarget[] = [];
    for (const provider of this.reviewTargets.values()) {
      const target = await provider.resolve(id);
      if (target) targets.push(target);
    }
    return targets;
  }

  async listAdvisorTools(): Promise<AdvisorTool[]> {
    const tools: AdvisorTool[] = [];
    for (const provider of this.advisorTools) tools.push(...(await provider.tools()));
    return tools;
  }

  async listReminderRules(): Promise<ReminderRule[]> {
    const rules: ReminderRule[] = [];
    for (const provider of this.reminderRules) rules.push(...(await provider.rules()));
    return rules;
  }

  async listHomeTiles(): Promise<HomeTile[]> {
    const tiles: HomeTile[] = [];
    for (const provider of this.homeTiles) tiles.push(...(await provider.tiles()));
    return tiles;
  }

  async listProfileSections(): Promise<ProfileSection[]> {
    const sections: ProfileSection[] = [];
    for (const provider of this.profileSections) sections.push(...(await provider.sections()));
    return sections;
  }

  knowsLinkTarget(type: string): boolean {
    return this.linkTargets.some((provider) => provider.types().includes(type));
  }

  async resolveLinkTarget(type: string, id: string): Promise<LinkTarget | null> {
    for (const provider of this.linkTargets) {
      if (!provider.types().includes(type)) continue;
      const resolved = await provider.resolve(type, id);
      if (resolved) return resolved;
    }
    return null;
  }

  listDataExports(): readonly DataExportProvider[] {
    return this.dataExports;
  }

  registerDeskHold(provider: DeskHoldProvider): void {
    this.deskHolds.set(provider.lineType, provider);
  }

  deskHold(lineType: DeskHoldProvider['lineType']): DeskHoldProvider | undefined {
    return this.deskHolds.get(lineType);
  }

  registerDeskCheckIn(provider: DeskCheckInProvider): void {
    this.deskCheckIns.set(provider.targetType, provider);
  }

  deskCheckIn(targetType: DeskCheckInProvider['targetType']): DeskCheckInProvider | undefined {
    return this.deskCheckIns.get(targetType);
  }

  registerBookingUsage(source: BookingUsageSource): void {
    this.bookingUsage.set(source.refType, source);
  }

  bookingUsageSources(): readonly BookingUsageSource[] {
    return [...this.bookingUsage.values()];
  }

  registerStoredValue(provider: StoredValueProvider): void {
    this.storedValueProvider = provider;
  }

  storedValue(): StoredValueProvider | null {
    return this.storedValueProvider;
  }

  registerPrepaidSessions(provider: PrepaidSessionProvider): void {
    this.prepaidProvider = provider;
  }

  prepaidSessions(): PrepaidSessionProvider | null {
    return this.prepaidProvider;
  }

  registerAccountClosure(listener: AccountClosureListener): void {
    this.accountClosure.push(listener);
  }

  accountClosureListeners(): readonly AccountClosureListener[] {
    return this.accountClosure;
  }

  registerPhoneVerified(listener: PhoneVerifiedListener): void {
    this.phoneVerified.push(listener);
  }

  async notifyPhoneVerified(userId: string, phoneHash: string): Promise<void> {
    for (const listener of this.phoneVerified) {
      await listener.onPhoneVerified(userId, phoneHash);
    }
  }

  registerGearCatalogProducts(port: GearCatalogProductPort): void {
    this.catalogProducts = port;
  }

  gearCatalogProducts(): GearCatalogProductPort | null {
    return this.catalogProducts;
  }

  registerDemoCatalogSeed(hook: DemoCatalogSeedHook): void {
    const index = this.demoSeeds.findIndex((item) => item.id === hook.id);
    if (index >= 0) this.demoSeeds[index] = hook;
    else this.demoSeeds.push(hook);
  }

  demoCatalogSeeds(): readonly DemoCatalogSeedHook[] {
    return this.demoSeeds;
  }
}
