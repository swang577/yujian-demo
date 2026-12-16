import { Module } from '@nestjs/common';
import { NotificationsModule } from '../../core/notifications/notifications.module';
import { TenancyModule } from '../../core/tenancy/tenancy.module';
import { MerchantAlertsService } from './booking-notices.alerts.service';
import { MerchantAlertsController } from './booking-notices.controller';
import { BookingNoticesService } from './booking-notices.service';

@Module({
  imports: [NotificationsModule, TenancyModule],
  controllers: [MerchantAlertsController],
  providers: [BookingNoticesService, MerchantAlertsService],
})
export class BookingNoticesModule {}
