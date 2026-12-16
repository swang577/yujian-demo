import { Module } from '@nestjs/common';
import { CommerceModule } from '../../core/commerce/commerce.module';
import { TenantScopedGuard } from '../../core/tenancy/tenancy.guard';
import { TenancyModule } from '../../core/tenancy/tenancy.module';
import { SchedulingModule } from '../scheduling/scheduling.module';
import { CoachingController } from './coaching.controller';
import { CoachingMerchantController } from './coaching.merchant.controller';
import { LessonLineProvider } from './coaching.provider';
import { CoachingService } from './coaching.service';

@Module({
  imports: [TenancyModule, SchedulingModule, CommerceModule],
  controllers: [CoachingController, CoachingMerchantController],
  providers: [CoachingService, LessonLineProvider, TenantScopedGuard],
})
export class CoachingModule {}
