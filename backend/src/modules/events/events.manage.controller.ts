import { Body, Controller, Delete, Get, Headers, HttpCode, Inject, Param, Patch, Post, Query, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiBody, ApiHeader, ApiOperation, ApiQuery, ApiTags } from '@nestjs/swagger';
import { openApiSchema } from '../../core/kernel/http/openapi-schema';
import { CurrentTenant, MerchantAccess, TenantScopedGuard } from '../../core/tenancy/tenancy.guard';
import type { TenantContext } from '../../core/tenancy/tenancy.types';
import { parseInput, requireUuid } from '../clubs/clubs.http';
import { EventsBulkService } from './events.bulk.service';
import {
  BulkBodyDto,
  EventBodyDto,
  EventPatchBodyDto,
  ReasonBodyDto,
  bulkBodySchema,
  eventBodySchema,
  eventPatchSchema,
  manageQuerySchema,
  reasonBodySchema,
} from './events.dto';
import { EventsStaffService } from './events.staff.service';

const IDEMPOTENCY = ApiHeader({ name: 'Idempotency-Key', required: true });

@ApiTags('events')
@ApiBearerAuth()
@UseGuards(TenantScopedGuard)
@Controller('v1/events/manage')
export class EventsManageController {
  constructor(
    @Inject(EventsStaffService) private readonly staff: EventsStaffService,
    @Inject(EventsBulkService) private readonly bulk: EventsBulkService,
  ) {}

  @Get()
  @MerchantAccess('owner', 'manager', 'front_desk', 'coach')
  @ApiOperation({ operationId: 'listManagedEvents', summary: 'Events hosted at the own venues' })
  @ApiQuery({ name: 'from', required: false })
  @ApiQuery({ name: 'to', required: false })
  @ApiQuery({ name: 'status', required: false, enum: ['draft', 'published', 'completed', 'cancelled'] })
  list(@CurrentTenant() actor: TenantContext, @Query() query: Record<string, unknown>) {
    return this.staff.list(actor, parseInput(manageQuerySchema, query));
  }

  @Post()
  @MerchantAccess('owner', 'manager')
  @IDEMPOTENCY
  @ApiOperation({ operationId: 'createClubEvent', summary: 'Create a draft club game or tournament' })
  @ApiBody({ schema: openApiSchema(eventBodySchema) })
  create(@CurrentTenant() actor: TenantContext, @Headers('idempotency-key') key: string | undefined, @Body() body: EventBodyDto) {
    return this.staff.create(actor, key, parseInput(eventBodySchema, body));
  }

  // Declared before `:eventId`, which would otherwise swallow it.
  @Get('students')
  @MerchantAccess('owner', 'manager')
  @ApiOperation({ operationId: 'listClubStudents', summary: 'Own students who can be invited in bulk' })
  students(@CurrentTenant() actor: TenantContext) {
    return this.bulk.students(actor);
  }

  @Get(':eventId')
  @MerchantAccess('owner', 'manager', 'front_desk', 'coach')
  @ApiOperation({ operationId: 'getManagedEvent', summary: 'One own event with its version' })
  get(@CurrentTenant() actor: TenantContext, @Param('eventId') eventId: string) {
    return this.staff.get(actor, requireUuid(eventId));
  }

  @Patch(':eventId')
  @MerchantAccess('owner', 'manager')
  @IDEMPOTENCY
  @ApiOperation({ operationId: 'updateClubEvent', summary: 'Edit a draft, or what a published event still allows' })
  @ApiBody({ schema: openApiSchema(eventPatchSchema) })
  update(
    @CurrentTenant() actor: TenantContext,
    @Headers('idempotency-key') key: string | undefined,
    @Param('eventId') eventId: string,
    @Body() body: EventPatchBodyDto,
  ) {
    return this.staff.update(actor, key, requireUuid(eventId), parseInput(eventPatchSchema, body));
  }

  @Delete(':eventId')
  @MerchantAccess('owner', 'manager')
  @IDEMPOTENCY
  @ApiOperation({ operationId: 'deleteClubEventDraft', summary: 'Delete a draft' })
  deleteDraft(@CurrentTenant() actor: TenantContext, @Headers('idempotency-key') key: string | undefined, @Param('eventId') eventId: string) {
    return this.staff.deleteDraft(actor, key, requireUuid(eventId));
  }

  @Post(':eventId/bulk-registrations')
  @HttpCode(200)
  @MerchantAccess('owner', 'manager')
  @IDEMPOTENCY
  @ApiOperation({ operationId: 'bulkInviteStudents', summary: 'Invite students; each family accepts for itself' })
  @ApiBody({ schema: openApiSchema(bulkBodySchema) })
  bulkRegister(
    @CurrentTenant() actor: TenantContext,
    @Headers('idempotency-key') key: string | undefined,
    @Param('eventId') eventId: string,
    @Body() body: BulkBodyDto,
  ) {
    return this.bulk.register(actor, key, requireUuid(eventId), parseInput(bulkBodySchema, body));
  }

  @Get(':eventId/roster')
  @MerchantAccess('owner', 'manager', 'front_desk', 'coach')
  @ApiOperation({ operationId: 'getEventRoster', summary: 'Entrants of one own event' })
  roster(@CurrentTenant() actor: TenantContext, @Param('eventId') eventId: string) {
    return this.staff.roster(actor, requireUuid(eventId));
  }

  @Post('entries/:entryId/remove')
  @HttpCode(200)
  @MerchantAccess('owner', 'manager')
  @IDEMPOTENCY
  @ApiOperation({ operationId: 'removeEventEntry', summary: 'Remove one signup with an audited reason' })
  @ApiBody({ schema: openApiSchema(reasonBodySchema) })
  remove(
    @CurrentTenant() actor: TenantContext,
    @Headers('idempotency-key') key: string | undefined,
    @Param('entryId') entryId: string,
    @Body() body: ReasonBodyDto,
  ) {
    return this.staff.removeEntry(actor, key, requireUuid(entryId), parseInput(reasonBodySchema, body).reason);
  }

  @Post(':eventId/publish')
  @HttpCode(200)
  @MerchantAccess('owner', 'manager')
  @IDEMPOTENCY
  @ApiOperation({ operationId: 'publishClubEvent', summary: 'Publish a draft' })
  publish(@CurrentTenant() actor: TenantContext, @Headers('idempotency-key') key: string | undefined, @Param('eventId') eventId: string) {
    return this.staff.publish(actor, key, requireUuid(eventId));
  }

  @Post(':eventId/cancel')
  @HttpCode(200)
  @MerchantAccess('owner', 'manager')
  @IDEMPOTENCY
  @ApiOperation({ operationId: 'cancelClubEvent', summary: 'Cancel an event and every signup' })
  @ApiBody({ schema: openApiSchema(reasonBodySchema) })
  cancel(
    @CurrentTenant() actor: TenantContext,
    @Headers('idempotency-key') key: string | undefined,
    @Param('eventId') eventId: string,
    @Body() body: ReasonBodyDto,
  ) {
    return this.staff.cancel(actor, key, requireUuid(eventId), parseInput(reasonBodySchema, body).reason);
  }

  @Post(':eventId/complete')
  @HttpCode(200)
  @MerchantAccess('owner', 'manager')
  @IDEMPOTENCY
  @ApiOperation({ operationId: 'completeClubEvent', summary: 'Close a started event' })
  complete(@CurrentTenant() actor: TenantContext, @Headers('idempotency-key') key: string | undefined, @Param('eventId') eventId: string) {
    return this.staff.complete(actor, key, requireUuid(eventId));
  }
}
