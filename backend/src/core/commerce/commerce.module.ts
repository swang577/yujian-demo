import { Module } from '@nestjs/common';
import { CommerceAdminController, CommerceAdminRefundsController } from './commerce-admin.controller';
import { CommerceWebhookController, PaymentWebhookAliasController } from './commerce-webhook.controller';
import { CommerceController } from './commerce.controller';
import { CommerceService } from './commerce.service';
import { FixtureCatalog } from './fixture-line.provider';

@Module({
  controllers: [CommerceController, CommerceAdminController, CommerceAdminRefundsController, CommerceWebhookController, PaymentWebhookAliasController],
  providers: [CommerceService, FixtureCatalog],
  exports: [CommerceService, FixtureCatalog],
})
export class CommerceModule {}
