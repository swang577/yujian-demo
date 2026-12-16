import { Module } from '@nestjs/common';
import { TenantScopedGuard } from '../../core/tenancy/tenancy.guard';
import { TenancyModule } from '../../core/tenancy/tenancy.module';
import { MemberCardController, MemberCardMerchantController } from './member-card.controller';
import { MemberCardService } from './member-card.service';

@Module({
  imports: [TenancyModule],
  controllers: [MemberCardController, MemberCardMerchantController],
  providers: [MemberCardService, TenantScopedGuard],
  exports: [MemberCardService],
})
export class MemberCardModule {}
