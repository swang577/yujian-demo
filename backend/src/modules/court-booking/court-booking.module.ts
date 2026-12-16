import { Module } from '@nestjs/common';
import { CommerceModule } from '../../core/commerce/commerce.module';
import { TenantScopedGuard } from '../../core/tenancy/tenancy.guard';
import { TenancyModule } from '../../core/tenancy/tenancy.module';
import { SchedulingModule } from '../scheduling/scheduling.module';
import { CourtBookingController } from './court-booking.controller';
import { CourtBookingMerchantController } from './court-booking.merchant.controller';
import { CourtBookingLineProvider } from './court-booking.provider';
import { CourtBookingService } from './court-booking.service';
import { CourtShareController } from './court-share.controller';
import { CourtShareLineProviders } from './court-share.provider';
import { CourtShareService } from './court-share.service';

@Module({
  imports: [TenancyModule, SchedulingModule, CommerceModule],
  controllers: [CourtBookingController, CourtBookingMerchantController, CourtShareController],
  providers: [CourtBookingService, CourtBookingLineProvider, CourtShareService, CourtShareLineProviders, TenantScopedGuard],
})
export class CourtBookingModule {}
