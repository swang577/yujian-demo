import { Module } from '@nestjs/common';
import { TenantScopedGuard } from '../../core/tenancy/tenancy.guard';
import { TenancyModule } from '../../core/tenancy/tenancy.module';
import { PilotDashboardAdminController, VenueRecordsController } from './venue-records.controller';
import { PilotDashboardService } from './pilot-dashboard.service';
import { VenueRecordsService } from './venue-records.service';

@Module({
  imports: [TenancyModule],
  controllers: [VenueRecordsController, PilotDashboardAdminController],
  providers: [VenueRecordsService, PilotDashboardService, TenantScopedGuard],
})
export class VenueRecordsModule {}
