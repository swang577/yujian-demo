import { Module } from '@nestjs/common';
import { CommerceModule } from '../../core/commerce/commerce.module';
import { ConsentModule } from '../../core/consent/consent.module';
import { NotificationsModule } from '../../core/notifications/notifications.module';
import { ShopAdminController } from './shop.admin.controller';
import { ShopBuyerService } from './shop.buyer.service';
import { ShopCatalogService } from './shop.catalog.service';
import { ShopConsumers } from './shop.consumers';
import { ShopController, ShopPublicController } from './shop.controller';
import { ShopFulfilmentService } from './shop.fulfilment.service';
import { ShopCheckoutLines } from './shop.provider';

@Module({
  imports: [CommerceModule, ConsentModule, NotificationsModule],
  controllers: [ShopPublicController, ShopController, ShopAdminController],
  providers: [ShopCatalogService, ShopBuyerService, ShopFulfilmentService, ShopCheckoutLines, ShopConsumers],
})
export class ShopModule {}
