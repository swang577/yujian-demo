import { Body, Controller, Get, Headers, HttpCode, Inject, Param, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiBody, ApiHeader, ApiOkResponse, ApiOperation, ApiQuery, ApiTags } from '@nestjs/swagger';
import { z } from 'zod';
import { Public, CurrentUser, type AuthenticatedUser } from '../../core/kernel/auth/decorators';
import { ApiException } from '../../core/kernel/http/api.exception';
import { openApiSchema } from '../../core/kernel/http/openapi-schema';
import { MoveQuoteDto, moveQuoteRequest, moveQuoteResult, cancelBookingSchema, parseCancel, RescheduleDto, rescheduleSchema } from '../scheduling/booking.dto';
import {
  CheckInDto,
  checkInSchema,
  CreateLessonBookingDto,
  createLessonBookingSchema,
  CreateLessonHoldDto,
  createLessonHoldSchema,
  LessonQuoteDto,
  lessonQuoteSchema,
  myLessonBookingListSchema,
} from './coaching.dto';
import { CoachingService } from './coaching.service';

@ApiTags('coaching')
@Controller('v1/coaching')
export class CoachingController {
  constructor(@Inject(CoachingService) private readonly coaching: CoachingService) {}

  @Public()
  @Get('tenants/:tenantId/coaches')
  @ApiOperation({ operationId: 'listCoaches', summary: 'List coaches for a verified tenant' })
  @ApiQuery({ name: 'weapon', required: false, schema: { type: 'string', enum: ['foil', 'epee', 'sabre'] } })
  listCoaches(@Param('tenantId') tenantId: string, @Query('weapon') weapon?: string) {
    if (!z.uuid().safeParse(tenantId).success) throw new ApiException(400, 'VALIDATION_FAILED');
    return this.coaching.listCoaches(tenantId, weapon);
  }

  @Public()
  @Get('coaches/:coachProfileId')
  @ApiOperation({ operationId: 'getCoach', summary: 'Read a public coach profile' })
  getCoach(@Param('coachProfileId') coachProfileId: string) {
    if (!z.uuid().safeParse(coachProfileId).success) throw new ApiException(400, 'VALIDATION_FAILED');
    return this.coaching.getCoach(coachProfileId);
  }

  @Public()
  @Get('coaches/:coachProfileId/slots')
  @ApiOperation({ operationId: 'listCoachSlots', summary: 'List free slots for a coach' })
  @ApiQuery({ name: 'from', required: true, schema: { type: 'string', format: 'date' } })
  @ApiQuery({ name: 'to', required: true, schema: { type: 'string', format: 'date' } })
  listSlots(@Param('coachProfileId') coachProfileId: string, @Query('from') from?: string, @Query('to') to?: string) {
    if (!z.uuid().safeParse(coachProfileId).success) throw new ApiException(400, 'VALIDATION_FAILED');
    return this.coaching.listSlots(coachProfileId, from, to);
  }

  @ApiBearerAuth()
  @Post('lesson-holds')
  @ApiOperation({ operationId: 'createLessonHold', summary: 'Price a trial or private lesson from the coach hourly rate' })
  @ApiBody({ schema: openApiSchema(createLessonHoldSchema) })
  hold(@CurrentUser() user: AuthenticatedUser, @Body() body: CreateLessonHoldDto) {
    return this.coaching.createHold(user.id, body);
  }

  @ApiBearerAuth()
  @Get('lesson-bookings')
  @ApiOperation({ operationId: 'listMyLessonBookings', summary: 'My lesson bookings, however they were paid' })
  @ApiQuery({ name: 'scope', required: false, enum: ['upcoming', 'past'] })
  @ApiQuery({ name: 'cursor', required: false })
  @ApiQuery({ name: 'limit', required: false })
  @ApiOkResponse({ schema: openApiSchema(myLessonBookingListSchema) })
  listMine(
    @CurrentUser() user: AuthenticatedUser,
    @Query('scope') scope?: string,
    @Query('cursor') cursor?: string,
    @Query('limit') limit?: string,
  ) {
    return this.coaching.listMine(user.id, { scope, cursor, limit });
  }

  @ApiBearerAuth()
  @Get('lesson-bookings/:bookingId')
  @ApiOperation({ operationId: 'getLessonBooking', summary: 'Read a lesson booking' })
  getBooking(
    @CurrentUser() user: AuthenticatedUser,
    @Param('bookingId') bookingId: string,
    @Headers('x-tenant-id') tenantHeader?: string | string[],
  ) {
    if (!z.uuid().safeParse(bookingId).success) throw new ApiException(400, 'VALIDATION_FAILED');
    return this.coaching.getBooking(user.id, bookingId, oneHeader(tenantHeader));
  }

  @ApiBearerAuth()
  @Post('lesson-bookings/:bookingId/cancel')
  @HttpCode(200)
  @ApiOperation({ operationId: 'cancelLessonBooking', summary: 'Cancel a confirmed lesson and release its slots' })
  @ApiBody({ schema: openApiSchema(cancelBookingSchema), required: false })
  cancel(
    @CurrentUser() user: AuthenticatedUser,
    @Param('bookingId') bookingId: string,
    @Body() body: unknown,
    @Headers('x-tenant-id') tenantHeader?: string | string[],
  ) {
    return this.coaching.cancel(user.id, uuid(bookingId), oneHeader(tenantHeader), parseCancel(body));
  }

  @ApiBearerAuth()
  @Post('lesson-quote')
  @HttpCode(200)
  @ApiOperation({ operationId: 'quoteLessonBooking', summary: 'Price, payment methods and the cancel and no-show consequence' })
  @ApiBody({ schema: openApiSchema(lessonQuoteSchema) })
  quote(@CurrentUser() user: AuthenticatedUser, @Body() body: LessonQuoteDto) {
    return this.coaching.quoteBooking(user.id, body);
  }

  @ApiBearerAuth()
  @Post('lesson-bookings')
  @ApiOperation({ operationId: 'createPrepaidLessonBooking', summary: 'Book and pay with a package or the member card' })
  @ApiHeader({ name: 'Idempotency-Key', required: true })
  @ApiBody({ schema: openApiSchema(createLessonBookingSchema) })
  book(@CurrentUser() user: AuthenticatedUser, @Body() body: CreateLessonBookingDto, @Headers('idempotency-key') key?: string) {
    return this.coaching.bookPrepaid(user.id, key ?? '', body);
  }

  @ApiBearerAuth()
  @Get('lesson-bookings/:bookingId/cancellation-quote')
  @ApiOperation({ operationId: 'quoteLessonCancellation', summary: 'What cancelling now would return or keep' })
  cancellationQuote(
    @CurrentUser() user: AuthenticatedUser,
    @Param('bookingId') bookingId: string,
    @Headers('x-tenant-id') tenantHeader?: string | string[],
  ) {
    return this.coaching.cancellationQuote(user.id, uuid(bookingId), oneHeader(tenantHeader));
  }

  @ApiBearerAuth()
  @Post('lesson-bookings/:bookingId/reschedule-quote')
  @HttpCode(200)
  @ApiOperation({ operationId: 'quoteLessonReschedule', summary: 'Preview a staff reschedule without changing slots or balances' })
  @ApiHeader({ name: 'X-Tenant-Id', required: true })
  @ApiBody({ schema: openApiSchema(moveQuoteRequest) })
  @ApiOkResponse({ schema: openApiSchema(moveQuoteResult) })
  rescheduleQuote(
    @CurrentUser() user: AuthenticatedUser,
    @Param('bookingId') bookingId: string,
    @Body() body: MoveQuoteDto,
    @Headers('x-tenant-id') tenantHeader?: string | string[],
  ) {
    return this.coaching.rescheduleQuote(user.id, uuid(bookingId), body.slotIds, oneHeader(tenantHeader));
  }

  @ApiBearerAuth()
  @Post('lesson-bookings/:bookingId/reschedule')
  @HttpCode(200)
  @ApiOperation({ operationId: 'rescheduleLessonBooking', summary: 'Move a lesson to other slots of the same coach' })
  @ApiBody({ schema: openApiSchema(rescheduleSchema) })
  reschedule(
    @CurrentUser() user: AuthenticatedUser,
    @Param('bookingId') bookingId: string,
    @Body() body: RescheduleDto,
    @Headers('x-tenant-id') tenantHeader?: string | string[],
  ) {
    return this.coaching.reschedule(user.id, uuid(bookingId), body, oneHeader(tenantHeader));
  }

  @ApiBearerAuth()
  @Get('lesson-bookings/:bookingId/check-in-qr')
  @ApiOperation({ operationId: 'getLessonCheckInQr', summary: 'Issue a signed lesson check-in QR payload' })
  qr(@CurrentUser() user: AuthenticatedUser, @Param('bookingId') bookingId: string) {
    if (!z.uuid().safeParse(bookingId).success) throw new ApiException(400, 'VALIDATION_FAILED');
    return this.coaching.checkInQr(user.id, bookingId);
  }

  @ApiBearerAuth()
  @Post('lesson-bookings/:bookingId/check-in')
  @HttpCode(200)
  @ApiOperation({ operationId: 'checkInLessonBooking', summary: 'Check in a lesson with a signed token or as staff' })
  @ApiBody({ schema: openApiSchema(checkInSchema) })
  checkIn(
    @CurrentUser() user: AuthenticatedUser,
    @Param('bookingId') bookingId: string,
    @Body() body: CheckInDto,
    @Headers('x-tenant-id') tenantHeader?: string | string[],
  ) {
    if (!z.uuid().safeParse(bookingId).success) throw new ApiException(400, 'VALIDATION_FAILED');
    return this.coaching.checkIn(user.id, bookingId, body.token, oneHeader(tenantHeader));
  }
}

function uuid(value: string): string {
  if (!z.uuid().safeParse(value).success) throw new ApiException(400, 'VALIDATION_FAILED');
  return value;
}

function oneHeader(value: string | string[] | undefined): string | undefined {
  const header = Array.isArray(value) ? value[0] : value;
  const trimmed = header?.trim();
  return trimmed ? trimmed : undefined;
}
