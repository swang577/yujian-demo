import { type DynamicModule, Module, type Type } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { ThrottlerGuard, ThrottlerModule } from '@nestjs/throttler';
import { LoggerModule } from 'nestjs-pino';
import { AdaptersModule } from './adapters/adapters.module';
import { AdminModule } from './core/admin/admin.module';
import { CommerceMockWebhookModule } from './core/commerce/commerce-mock-webhook.module';
import { CommerceModule } from './core/commerce/commerce.module';
import { AppConfigModule } from './core/config/app-config.module';
import type { Env } from './core/config/env';
import { loggerOptions } from './core/config/logger';
import { ConsentRequiredGuard } from './core/consent/consent-required.guard';
import { ConsentModule } from './core/consent/consent.module';
import { AccountDeletionGuard } from './core/identity/account-deletion.guard';
import { IdentityModule } from './core/identity/identity.module';
import { JwtAuthGuard } from './core/kernel/auth/jwt-auth.guard';
import { RolesGuard } from './core/kernel/auth/roles.guard';
import { RedisThrottlerStorage } from './core/kernel/http/redis-throttler.storage';
import { KernelModule } from './core/kernel/kernel.module';
import { moduleDefinitions } from './core/kernel/module-definitions';
import { createRedis } from './core/kernel/redis';
import { RedisLifecycle } from './core/kernel/redis-lifecycle';
import { resolveEnabledModules, type RegisteredModule } from './core/kernel/registry';
import { MediaModule } from './core/media/media.module';
import { NotificationsModule } from './core/notifications/notifications.module';
import { ProfilesModule } from './core/profiles/profiles.module';
import { SportsModule } from './core/sports/sports.module';
import { TenancyModule } from './core/tenancy/tenancy.module';
import { ClassesModule } from './modules/classes/classes.module';
import { ClubsModule } from './modules/clubs/clubs.module';
import { EventsModule } from './modules/events/events.module';
import { CommunityModule } from './modules/community/community.module';
import { AiAdvisorModule } from './modules/ai-advisor/ai-advisor.module';
import { ReviewsModule } from './modules/reviews/reviews.module';
import { GearCatalogModule } from './modules/gear-catalog/gear-catalog.module';
import { GearLockerModule } from './modules/gear-locker/gear-locker.module';
import { GearSearchModule } from './modules/gear-search/gear-search.module';
import { GearRatingsModule } from './modules/gear-ratings/gear-ratings.module';
import { BookingNoticesModule } from './modules/booking-notices/booking-notices.module';
import { GuardianNoticesModule } from './modules/guardian-notices/guardian-notices.module';
import { MerchantReportsModule } from './modules/merchant-reports/merchant-reports.module';
import { PackagesModule } from './modules/packages/packages.module';
import { CoachingModule } from './modules/coaching/coaching.module';
import { MemberCardModule } from './modules/member-card/member-card.module';
import { CourtBookingModule } from './modules/court-booking/court-booking.module';
import { FrontDeskModule } from './modules/front-desk/front-desk.module';
import { SchedulingModule } from './modules/scheduling/scheduling.module';
import { RankingsModule } from './modules/rankings/rankings.module';
import { ShopModule } from './modules/shop/shop.module';
import { StringingModule } from './modules/stringing/stringing.module';
import { FeedbackModule } from './modules/feedback/feedback.module';
import { MemberImportModule } from './modules/member-import/member-import.module';
import { VenueRecordsModule } from './modules/venue-records/venue-records.module';
import { TemplateModule } from './modules/_template/template.module';

const moduleClasses: Record<string, Type> = {
  identity: IdentityModule,
  consent: ConsentModule,
  profiles: ProfilesModule,
  sports: SportsModule,
  tenancy: TenancyModule,
  media: MediaModule,
  notifications: NotificationsModule,
  commerce: CommerceModule,
  admin: AdminModule,
  scheduling: SchedulingModule,
  'member-card': MemberCardModule,
  'court-booking': CourtBookingModule,
  'front-desk': FrontDeskModule,
  coaching: CoachingModule,
  classes: ClassesModule,
  'booking-notices': BookingNoticesModule,
  'guardian-notices': GuardianNoticesModule,
  packages: PackagesModule,
  'merchant-reports': MerchantReportsModule,
  'gear-catalog': GearCatalogModule,
  'gear-ratings': GearRatingsModule,
  'gear-locker': GearLockerModule,
  'gear-search': GearSearchModule,
  community: CommunityModule,
  reviews: ReviewsModule,
  'ai-advisor': AiAdvisorModule,
  clubs: ClubsModule,
  events: EventsModule,
  rankings: RankingsModule,
  shop: ShopModule,
  stringing: StringingModule,
  'member-import': MemberImportModule,
  'venue-records': VenueRecordsModule,
  feedback: FeedbackModule,
  template: TemplateModule,
};

@Module({})
export class AppModule {
  static register(env: Env): DynamicModule {
    const resolved = resolveEnabledModules({
      modules: moduleDefinitions,
      enabledModules: env.ENABLED_MODULES,
      appEnv: env.APP_ENV,
    });
    const redis = createRedis(env.REDIS_URL);
    return {
      module: AppModule,
      imports: [
        AppConfigModule.register(env),
        LoggerModule.forRoot({
          pinoHttp: {
            ...loggerOptions(env.LOG_LEVEL),
            autoLogging:
              env.LOG_LEVEL === 'silent'
                ? false
                : { ignore: (req) => (req.url ?? '').includes('/artifact') },
          },
        }),
        ThrottlerModule.forRoot({
          throttlers: [{ name: 'default', ttl: 60_000, limit: 300 }],
          storage: new RedisThrottlerStorage(redis),
        }),
        KernelModule.register(resolved, redis),
        ...featureModules(resolved),
        ...(env.APP_ENV === 'production' ? [] : [CommerceMockWebhookModule]),
        AdaptersModule.register(env),
      ],
      providers: [
        RedisLifecycle,
        { provide: APP_GUARD, useClass: JwtAuthGuard },
        { provide: APP_GUARD, useClass: RolesGuard },
        { provide: APP_GUARD, useClass: AccountDeletionGuard },
        { provide: APP_GUARD, useClass: ConsentRequiredGuard },
        { provide: APP_GUARD, useClass: ThrottlerGuard },
      ],
    };
  }
}

function featureModules(resolved: readonly RegisteredModule[]): NonNullable<DynamicModule['imports']> {
  const imports: NonNullable<DynamicModule['imports']> = [];
  for (const mod of resolved) {
    if (mod.manifest.id === 'kernel') continue;
    const nestModule = moduleClasses[mod.manifest.id];
    if (!nestModule) throw new Error(`No Nest module for "${mod.manifest.id}"`);
    imports.push(nestModule);
  }
  return imports;
}
