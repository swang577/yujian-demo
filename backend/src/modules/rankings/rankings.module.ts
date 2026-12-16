import { Module } from '@nestjs/common';
import { NotificationsModule } from '../../core/notifications/notifications.module';
import { TenantScopedGuard } from '../../core/tenancy/tenancy.guard';
import { TenancyModule } from '../../core/tenancy/tenancy.module';
import { RankingsAdminController } from './rankings.admin.controller';
import { RankingsBoards } from './rankings.boards';
import { RankingsConsumers } from './rankings.consumers';
import { RankingsController } from './rankings.controller';
import { RankingsManageController } from './rankings.manage.controller';
import { RankingsService } from './rankings.service';

@Module({
  imports: [TenancyModule, NotificationsModule],
  controllers: [RankingsManageController, RankingsController, RankingsAdminController],
  providers: [RankingsService, RankingsBoards, RankingsConsumers, TenantScopedGuard],
})
export class RankingsModule {}
