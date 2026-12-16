import { Body, Controller, Get, Headers, HttpCode, Inject, Param, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiBody, ApiHeader, ApiOperation, ApiQuery, ApiTags } from '@nestjs/swagger';
import { AllowPendingConsent, CurrentUser, Roles, type AuthenticatedUser } from '../../core/kernel/auth/decorators';
import { openApiSchema } from '../../core/kernel/http/openapi-schema';
import { parseInput, requireUuid } from '../clubs/clubs.http';
import { ReasonBodyDto, adminQuerySchema, reasonBodySchema } from './events.dto';
import { EventsStaffService } from './events.staff.service';

@ApiTags('events')
@ApiBearerAuth()
@AllowPendingConsent()
@Roles('super_admin', 'ops', 'moderator')
@Controller('v1/admin/events')
export class EventsAdminController {
  constructor(@Inject(EventsStaffService) private readonly staff: EventsStaffService) {}

  @Get()
  @ApiOperation({ operationId: 'adminListEvents', summary: 'Search events of every club' })
  @ApiQuery({ name: 'q', required: false })
  @ApiQuery({ name: 'status', required: false })
  @ApiQuery({ name: 'limit', required: false })
  @ApiQuery({ name: 'offset', required: false })
  list(@Query() query: Record<string, unknown>) {
    return this.staff.adminList(parseInput(adminQuerySchema, query));
  }

  @Get('reports')
  @ApiOperation({ operationId: 'adminListEventReports', summary: 'Open event reports' })
  reports() {
    return this.staff.adminReports();
  }

  @Post(':eventId/hide')
  @HttpCode(200)
  @ApiHeader({ name: 'Idempotency-Key', required: true })
  @ApiOperation({ operationId: 'adminHideEvent', summary: 'Hide and cancel an event with an audited reason' })
  @ApiBody({ schema: openApiSchema(reasonBodySchema) })
  hide(
    @CurrentUser() user: AuthenticatedUser,
    @Headers('idempotency-key') key: string | undefined,
    @Param('eventId') eventId: string,
    @Body() body: ReasonBodyDto,
  ) {
    return this.staff.adminHide(user.id, key, requireUuid(eventId), parseInput(reasonBodySchema, body).reason);
  }
}
