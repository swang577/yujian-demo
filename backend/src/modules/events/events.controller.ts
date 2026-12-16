import { Body, Controller, Get, Headers, HttpCode, Inject, Param, Post, Query, Req } from '@nestjs/common';
import { ApiBearerAuth, ApiBody, ApiHeader, ApiOperation, ApiQuery, ApiTags } from '@nestjs/swagger';
import { CurrentUser, OptionalAuth, Public, type AuthenticatedUser } from '../../core/kernel/auth/decorators';
import { openApiSchema } from '../../core/kernel/http/openapi-schema';
import { parseInput, requireUuid } from '../clubs/clubs.http';
import {
  AcceptInviteBodyDto,
  CancelEntryBodyDto,
  EventBodyDto,
  ReasonBodyDto,
  RegisterBodyDto,
  ReportBodyDto,
  acceptInviteBodySchema,
  cancelEntryBodySchema,
  emptyBodySchema,
  eventBodySchema,
  eventQuerySchema,
  myQuerySchema,
  reasonBodySchema,
  registerBodySchema,
  reportBodySchema,
} from './events.dto';
import { EventsInvitesService } from './events.invites.service';
import { EVENT_SPORTS } from './events.policy';
import { EventsService } from './events.service';

const IDEMPOTENCY = ApiHeader({ name: 'Idempotency-Key', required: true });

@ApiTags('events')
@Controller('v1/events')
export class EventsController {
  constructor(
    @Inject(EventsService) private readonly events: EventsService,
    @Inject(EventsInvitesService) private readonly invites: EventsInvitesService,
  ) {}

  @Public()
  @Get()
  @ApiOperation({ operationId: 'listEvents', summary: 'List published games or tournaments, soonest first' })
  @ApiQuery({ name: 'kind', required: true, enum: ['game', 'tournament'] })
  @ApiQuery({ name: 'sport', required: false, enum: [...EVENT_SPORTS] })
  @ApiQuery({ name: 'cityCode', required: false })
  @ApiQuery({ name: 'districtCode', required: false })
  @ApiQuery({ name: 'clubId', required: false })
  @ApiQuery({ name: 'venueId', required: false })
  @ApiQuery({ name: 'discipline', required: false, enum: ['singles', 'doubles'] })
  @ApiQuery({ name: 'genderRule', required: false, enum: ['open', 'men', 'women', 'mixed'] })
  @ApiQuery({ name: 'rated', required: false, enum: ['true', 'false'] })
  @ApiQuery({ name: 'level', required: false })
  @ApiQuery({ name: 'from', required: false })
  @ApiQuery({ name: 'to', required: false })
  @ApiQuery({ name: 'cursor', required: false })
  @ApiQuery({ name: 'limit', required: false })
  list(@Query() query: Record<string, unknown>) {
    return this.events.list(parseInput(eventQuerySchema, query));
  }

  @ApiBearerAuth()
  @Get('me/registrations')
  @ApiOperation({ operationId: 'listMyEventRegistrations', summary: 'Own and household signups, and own hosted games' })
  @ApiQuery({ name: 'state', required: false, enum: ['upcoming', 'past'] })
  mine(@CurrentUser() user: AuthenticatedUser, @Query() query: Record<string, unknown>) {
    return this.events.mine(user.id, parseInput(myQuerySchema, query).state);
  }

  @ApiBearerAuth()
  @Get('invites/:code')
  @ApiOperation({ operationId: 'getEventInvite', summary: 'What a partner code invites to' })
  invite(@CurrentUser() user: AuthenticatedUser, @Param('code') code: string) {
    return this.invites.preview(user.id, code);
  }

  @ApiBearerAuth()
  @Post('invites/:code/accept')
  @HttpCode(200)
  @IDEMPOTENCY
  @ApiOperation({ operationId: 'acceptEventInvite', summary: 'Join as the partner with an own member' })
  @ApiBody({ schema: openApiSchema(acceptInviteBodySchema) })
  acceptCode(
    @CurrentUser() user: AuthenticatedUser,
    @Headers('idempotency-key') key: string | undefined,
    @Param('code') code: string,
    @Body() body: AcceptInviteBodyDto,
  ) {
    return this.invites.acceptCode(user.id, key, code, parseInput(acceptInviteBodySchema, body).memberId);
  }

  @ApiBearerAuth()
  @Post('entries/:entryId/accept')
  @HttpCode(200)
  @IDEMPOTENCY
  @ApiOperation({ operationId: 'acceptEventEntry', summary: 'Accept a club invitation' })
  @ApiBody({ schema: openApiSchema(emptyBodySchema) })
  accept(
    @CurrentUser() user: AuthenticatedUser,
    @Headers('idempotency-key') key: string | undefined,
    @Param('entryId') entryId: string,
    @Body() body: Record<string, unknown>,
  ) {
    parseInput(emptyBodySchema, body ?? {});
    return this.invites.acceptEntry(user.id, key, requireUuid(entryId));
  }

  @ApiBearerAuth()
  @Post('entries/:entryId/decline')
  @HttpCode(200)
  @IDEMPOTENCY
  @ApiOperation({ operationId: 'declineEventEntry', summary: 'Turn an invitation down' })
  @ApiBody({ schema: openApiSchema(emptyBodySchema) })
  decline(
    @CurrentUser() user: AuthenticatedUser,
    @Headers('idempotency-key') key: string | undefined,
    @Param('entryId') entryId: string,
    @Body() body: Record<string, unknown>,
  ) {
    parseInput(emptyBodySchema, body ?? {});
    return this.invites.declineEntry(user.id, key, requireUuid(entryId));
  }

  @ApiBearerAuth()
  @Get(':eventId/eligibility')
  @ApiOperation({ operationId: 'getEventEligibility', summary: 'Which household members may enter which division' })
  eligibility(@CurrentUser() user: AuthenticatedUser, @Param('eventId') eventId: string) {
    return this.invites.eligibility(user.id, requireUuid(eventId));
  }

  @Public()
  @OptionalAuth()
  @Get(':eventId')
  @ApiOperation({ operationId: 'getEvent', summary: 'Read one event; signed-in entrants also see masked names' })
  detail(@Param('eventId') eventId: string, @Req() request: { user?: AuthenticatedUser }) {
    return this.events.detail(requireUuid(eventId), request.user?.id ?? null);
  }

  @ApiBearerAuth()
  @Post('games')
  @IDEMPOTENCY
  @ApiOperation({ operationId: 'createGame', summary: 'Create and publish a free casual game' })
  @ApiBody({ schema: openApiSchema(eventBodySchema) })
  createGame(@CurrentUser() user: AuthenticatedUser, @Headers('idempotency-key') key: string | undefined, @Body() body: EventBodyDto) {
    return this.events.createGame(user.id, key, parseInput(eventBodySchema, body));
  }

  @ApiBearerAuth()
  @Post('entries/:entryId/cancel')
  @HttpCode(200)
  @IDEMPOTENCY
  @ApiOperation({ operationId: 'cancelEventEntry', summary: 'Cancel one signup and give the place to the waitlist' })
  @ApiBody({ schema: openApiSchema(cancelEntryBodySchema) })
  cancelEntry(
    @CurrentUser() user: AuthenticatedUser,
    @Headers('idempotency-key') key: string | undefined,
    @Param('entryId') entryId: string,
    @Body() body: CancelEntryBodyDto,
  ) {
    const { acknowledgeNoRefund } = parseInput(cancelEntryBodySchema, body ?? {});
    return this.events.cancelEntry(user.id, key, requireUuid(entryId), acknowledgeNoRefund);
  }

  @ApiBearerAuth()
  @Post(':eventId/cancel')
  @HttpCode(200)
  @IDEMPOTENCY
  @ApiOperation({ operationId: 'cancelMyGame', summary: 'The creator cancels their own game' })
  @ApiBody({ schema: openApiSchema(reasonBodySchema) })
  cancel(
    @CurrentUser() user: AuthenticatedUser,
    @Headers('idempotency-key') key: string | undefined,
    @Param('eventId') eventId: string,
    @Body() body: ReasonBodyDto,
  ) {
    return this.events.cancelOwnGame(user.id, key, requireUuid(eventId), parseInput(reasonBodySchema, body).reason);
  }

  @ApiBearerAuth()
  @Post(':eventId/registrations')
  @IDEMPOTENCY
  @ApiOperation({ operationId: 'registerForEvent', summary: 'Sign up oneself or household members, all or nothing' })
  @ApiBody({ schema: openApiSchema(registerBodySchema) })
  register(
    @CurrentUser() user: AuthenticatedUser,
    @Headers('idempotency-key') key: string | undefined,
    @Param('eventId') eventId: string,
    @Body() body: RegisterBodyDto,
  ) {
    return this.events.register(user.id, key, requireUuid(eventId), parseInput(registerBodySchema, body));
  }

  @ApiBearerAuth()
  @Post(':eventId/reports')
  @ApiOperation({ operationId: 'reportEvent', summary: 'Report an event to the platform' })
  @ApiBody({ schema: openApiSchema(reportBodySchema) })
  report(@CurrentUser() user: AuthenticatedUser, @Param('eventId') eventId: string, @Body() body: ReportBodyDto) {
    return this.events.report(user.id, requireUuid(eventId), parseInput(reportBodySchema, body));
  }
}
