import { Module } from '@nestjs/common';
import { TenantScopedGuard } from '../../core/tenancy/tenancy.guard';
import { TenancyModule } from '../../core/tenancy/tenancy.module';
import { ClassesController } from './classes.controller';
import { ClassesMerchantController } from './classes.merchant.controller';
import { ClassesService } from './classes.service';

import { SchedulingModule } from '../scheduling/scheduling.module';

@Module({
  imports: [SchedulingModule, TenancyModule],
  controllers: [ClassesController, ClassesMerchantController],
  providers: [ClassesService, TenantScopedGuard],
  exports: [ClassesService],
})
export class ClassesModule {}
