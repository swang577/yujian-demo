import { Module } from '@nestjs/common';
import { TenantScopedGuard } from '../../core/tenancy/tenancy.guard';
import { TenancyModule } from '../../core/tenancy/tenancy.module';
import { MerchantReportsController } from './merchant-reports.controller';
import { MerchantReportsService } from './merchant-reports.service';

@Module({
  imports: [TenancyModule],
  controllers: [MerchantReportsController],
  providers: [MerchantReportsService, TenantScopedGuard],
})
export class MerchantReportsModule {}
