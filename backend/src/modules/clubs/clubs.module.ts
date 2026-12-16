import { Module } from '@nestjs/common';
import { TenantScopedGuard } from '../../core/tenancy/tenancy.guard';
import { TenancyModule } from '../../core/tenancy/tenancy.module';
import { ClubsAdminController } from './clubs.admin.controller';
import { ClubsController } from './clubs.controller';
import { ClubsMerchantController } from './clubs.merchant.controller';
import { ClubsService } from './clubs.service';

@Module({
  imports: [TenancyModule],
  // Order matters: `GET /v1/clubs/me` must be registered before `GET /v1/clubs/:tenantId`.
  controllers: [ClubsMerchantController, ClubsController, ClubsAdminController],
  providers: [ClubsService, TenantScopedGuard],
  exports: [ClubsService],
})
export class ClubsModule {}
