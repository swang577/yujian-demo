import { Module } from '@nestjs/common';
import { NotificationsModule } from '../../core/notifications/notifications.module';
import { CommunityAdminController } from './community.admin.controller';
import { CommunityController } from './community.controller';
import { CommunityService } from './community.service';

@Module({
  imports: [NotificationsModule],
  controllers: [CommunityController, CommunityAdminController],
  providers: [CommunityService],
})
export class CommunityModule {}
