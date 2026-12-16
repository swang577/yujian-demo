import { Module } from '@nestjs/common';
import { NotificationsModule } from '../../core/notifications/notifications.module';
import { GuardianNoticesController } from './guardian-notices.controller';
import { GuardianNoticesService } from './guardian-notices.service';

@Module({
  imports: [NotificationsModule],
  controllers: [GuardianNoticesController],
  providers: [GuardianNoticesService],
})
export class GuardianNoticesModule {}
