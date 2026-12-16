import { Module } from '@nestjs/common';
import { CommerceModule } from '../../core/commerce/commerce.module';
import { TenantScopedGuard } from '../../core/tenancy/tenancy.guard';
import { TenancyModule } from '../../core/tenancy/tenancy.module';
import { BookingEngine } from './booking-engine.service';
import { BookingRulesController, BookingRulesMerchantController } from './booking-rules.controller';
import { BookingRulesService } from './booking-rules.service';
import { SchedulingAvailabilityController } from './scheduling.controller';
import { InternalServiceGuard } from './scheduling.guard';
import { SchedulingInternalController } from './scheduling.internal.controller';
import { SchedulingMerchantController } from './scheduling.merchant.controller';
import { SchedulingService } from './scheduling.service';

@Module({
  imports: [TenancyModule, CommerceModule],
  controllers: [
    SchedulingAvailabilityController,
    SchedulingMerchantController,
    SchedulingInternalController,
    BookingRulesController,
    BookingRulesMerchantController,
  ],
  providers: [SchedulingService, BookingRulesService, BookingEngine, InternalServiceGuard, TenantScopedGuard],
  exports: [SchedulingService, BookingRulesService, BookingEngine],
})
export class SchedulingModule {}
