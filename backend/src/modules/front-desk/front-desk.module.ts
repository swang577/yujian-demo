import { Module } from '@nestjs/common';
import { CommerceModule } from '../../core/commerce/commerce.module';
import { TenantScopedGuard } from '../../core/tenancy/tenancy.guard';
import { TenancyModule } from '../../core/tenancy/tenancy.module';
import { SchedulingModule } from '../scheduling/scheduling.module';
import { FrontDeskController, FrontDeskMeController } from './front-desk.controller';
import { FrontDeskService } from './front-desk.service';

@Module({
  imports: [TenancyModule, SchedulingModule, CommerceModule],
  controllers: [FrontDeskController, FrontDeskMeController],
  providers: [FrontDeskService, TenantScopedGuard],
})
export class FrontDeskModule {}
