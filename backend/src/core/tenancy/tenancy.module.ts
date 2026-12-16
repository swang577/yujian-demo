import { Module } from '@nestjs/common';
import { TenantScopedGuard } from './tenancy.guard';
import { TenancyController } from './tenancy.controller';
import { TenancyService } from './tenancy.service';

@Module({
  controllers: [TenancyController],
  providers: [TenancyService, TenantScopedGuard],
  exports: [TenancyService],
})
export class TenancyModule {}
