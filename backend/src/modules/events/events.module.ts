import { Module } from '@nestjs/common';
import { CommerceModule } from '../../core/commerce/commerce.module';
import { NotificationsModule } from '../../core/notifications/notifications.module';
import { TenantScopedGuard } from '../../core/tenancy/tenancy.guard';
import { TenancyModule } from '../../core/tenancy/tenancy.module';
import { EventsBulkService } from './events.bulk.service';
import { EventEntryCheckout } from './events.checkout';
import { EventsSettlement } from './events.settlement';
import { EventsAdminController } from './events.admin.controller';
import { EventsConsumers } from './events.consumers';
import { EventsController } from './events.controller';
import { EventsInvitesService } from './events.invites.service';
import { EventsManageController } from './events.manage.controller';
import { EventsService } from './events.service';
import { EventsStaffService } from './events.staff.service';

@Module({
  imports: [TenancyModule, NotificationsModule, CommerceModule],
  // Order matters: `GET /v1/events/manage` must be registered before `GET /v1/events/:eventId`.
  controllers: [EventsManageController, EventsController, EventsAdminController],
  providers: [EventEntryCheckout, EventsSettlement, EventsService, EventsStaffService, EventsInvitesService, EventsBulkService, EventsConsumers, TenantScopedGuard],
})
export class EventsModule {}
