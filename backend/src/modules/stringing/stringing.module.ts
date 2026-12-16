import { Module } from '@nestjs/common';
import { CommerceModule } from '../../core/commerce/commerce.module';
import { NotificationsModule } from '../../core/notifications/notifications.module';
import { TenantScopedGuard } from '../../core/tenancy/tenancy.guard';
import { TenancyModule } from '../../core/tenancy/tenancy.module';
import { StringingAdminController } from './stringing.admin.controller';
import { StringingCatalogService } from './stringing.catalog.service';
import { StringingConsumers } from './stringing.consumers';
import { StringingController, StringingPublicController } from './stringing.controller';
import { StringingMerchantController } from './stringing.merchant.controller';
import { StringingOrderService } from './stringing.order.service';
import { StringingCheckout } from './stringing.provider';

@Module({
  imports: [TenancyModule, CommerceModule, NotificationsModule],
  controllers: [StringingPublicController, StringingController, StringingMerchantController, StringingAdminController],
  providers: [StringingCatalogService, StringingOrderService, StringingCheckout, StringingConsumers, TenantScopedGuard],
})
export class StringingModule {}
