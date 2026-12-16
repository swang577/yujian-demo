import { Body, Controller, Get, Headers, HttpCode, Inject, Param, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiBody, ApiHeader, ApiOkResponse, ApiOperation, ApiQuery, ApiTags } from '@nestjs/swagger';
import { z } from 'zod';
import { CurrentUser, type AuthenticatedUser } from '../../core/kernel/auth/decorators';
import { ApiException } from '../../core/kernel/http/api.exception';
import { openApiSchema } from '../../core/kernel/http/openapi-schema';
import { MoveQuoteDto, moveQuoteRequest, moveQuoteResult, cancelBookingSchema, parseCancel, RescheduleDto, rescheduleSchema } from '../scheduling/booking.dto';
import { CheckInDto, checkInSchema, CreateBookingDto, createBookingSchema, CreateHoldDto, createHoldSchema, myCourtBookingListSchema } from './court-booking.dto';
import { CourtBookingService } from './court-booking.service';

@ApiTags('court-booking')
@ApiBearerAuth()
@Controller('v1/court-booking')
export class CourtBookingController {
  constructor(@Inject(CourtBookingService) private readonly bookings: CourtBookingService) {}

  @Get('venues/:locationId/grid')
  @ApiOperation({ operationId: 'getCourtBookingGrid', summary: 'List priced court slots for one day' })
  @ApiQuery({ name: 'date', required: true, schema: { type: 'string', format: 'date' } })
  grid(@Param('locationId') locationId: string, @Query('date') date?: string) {
    if (!z.uuid().safeParse(locationId).success) throw new ApiException(400, 'VALIDATION_FAILED');
    return this.bookings.grid(locationId, date);
  }

  @Post('holds')
  @ApiOperation({ operationId: 'createCourtBookingHold', summary: 'Price and reserve a contiguous court selection' })
  @ApiBody({ schema: openApiSchema(createHoldSchema) })
  hold(@CurrentUser() user: AuthenticatedUser, @Body() body: CreateHoldDto) {
    return this.bookings.createHold(user.id, body);
  }

  @Get('bookings')
  @ApiOperation({ operationId: 'listMyCourtBookings', summary: 'My court bookings, however they were paid' })
  @ApiQuery({ name: 'scope', required: false, enum: ['upcoming', 'past'] })
  @ApiQuery({ name: 'cursor', required: false })
  @ApiQuery({ name: 'limit', required: false })
  @ApiOkResponse({ schema: openApiSchema(myCourtBookingListSchema) })
  listMine(
    @CurrentUser() user: AuthenticatedUser,
    @Query('scope') scope?: string,
    @Query('cursor') cursor?: string,
    @Query('limit') limit?: string,
  ) {
    return this.bookings.listMine(user.id, { scope, cursor, limit });
  }

  @Get('bookings/:bookingId')
  @ApiOperation({ operationId: 'getCourtBooking', summary: 'Read a court booking' })
  getBooking(
    @CurrentUser() user: AuthenticatedUser,
    @Param('bookingId') bookingId: string,
    @Headers('x-tenant-id') tenantHeader?: string | string[],
  ) {
    if (!z.uuid().safeParse(bookingId).success) throw new ApiException(400, 'VALIDATION_FAILED');
    return this.bookings.getBooking(user.id, bookingId, oneHeader(tenantHeader));
  }

  @Post('bookings/:bookingId/cancel')
  @HttpCode(200)
  @ApiOperation({ operationId: 'cancelCourtBooking', summary: 'Cancel a confirmed court booking' })
  @ApiBody({ schema: openApiSchema(cancelBookingSchema), required: false })
  cancel(
    @CurrentUser() user: AuthenticatedUser,
    @Param('bookingId') bookingId: string,
    @Body() body: unknown,
    @Headers('x-tenant-id') tenantHeader?: string | string[],
  ) {
    return this.bookings.cancel(user.id, uuid(bookingId), oneHeader(tenantHeader), parseCancel(body));
  }

  @Post('quote')
  @HttpCode(200)
  @ApiOperation({ operationId: 'quoteCourtBooking', summary: 'Price, payment methods and the cancel and no-show consequence' })
  @ApiBody({ schema: openApiSchema(createHoldSchema) })
  quote(@CurrentUser() user: AuthenticatedUser, @Body() body: CreateHoldDto) {
    return this.bookings.quoteBooking(user.id, body);
  }

  @Post('bookings')
  @ApiOperation({ operationId: 'createPrepaidCourtBooking', summary: 'Book and pay from the member card' })
  @ApiHeader({ name: 'Idempotency-Key', required: true })
  @ApiBody({ schema: openApiSchema(createBookingSchema) })
  book(@CurrentUser() user: AuthenticatedUser, @Body() body: CreateBookingDto, @Headers('idempotency-key') key?: string) {
    return this.bookings.bookPrepaid(user.id, key ?? '', body);
  }

  @Get('bookings/:bookingId/cancellation-quote')
  @ApiOperation({ operationId: 'quoteCourtBookingCancellation', summary: 'What cancelling now would return or keep' })
  cancellationQuote(
    @CurrentUser() user: AuthenticatedUser,
    @Param('bookingId') bookingId: string,
    @Headers('x-tenant-id') tenantHeader?: string | string[],
  ) {
    return this.bookings.cancellationQuote(user.id, uuid(bookingId), oneHeader(tenantHeader));
  }

  @Post('bookings/:bookingId/reschedule-quote')
  @HttpCode(200)
  @ApiOperation({ operationId: 'quoteCourtReschedule', summary: 'Preview a staff reschedule without changing slots or balances' })
  @ApiHeader({ name: 'X-Tenant-Id', required: true })
  @ApiBody({ schema: openApiSchema(moveQuoteRequest) })
  @ApiOkResponse({ schema: openApiSchema(moveQuoteResult) })
  rescheduleQuote(
    @CurrentUser() user: AuthenticatedUser,
    @Param('bookingId') bookingId: string,
    @Body() body: MoveQuoteDto,
    @Headers('x-tenant-id') tenantHeader?: string | string[],
  ) {
    return this.bookings.rescheduleQuote(user.id, uuid(bookingId), body.slotIds, oneHeader(tenantHeader));
  }

  @Post('bookings/:bookingId/reschedule')
  @HttpCode(200)
  @ApiOperation({ operationId: 'rescheduleCourtBooking', summary: 'Move a booking to other slots' })
  @ApiBody({ schema: openApiSchema(rescheduleSchema) })
  reschedule(
    @CurrentUser() user: AuthenticatedUser,
    @Param('bookingId') bookingId: string,
    @Body() body: RescheduleDto,
    @Headers('x-tenant-id') tenantHeader?: string | string[],
  ) {
    return this.bookings.reschedule(user.id, uuid(bookingId), body, oneHeader(tenantHeader));
  }

  @Get('bookings/:bookingId/check-in-qr')
  @ApiOperation({ operationId: 'getCourtBookingCheckInQr', summary: 'Issue a signed check-in QR payload' })
  qr(@CurrentUser() user: AuthenticatedUser, @Param('bookingId') bookingId: string) {
    if (!z.uuid().safeParse(bookingId).success) throw new ApiException(400, 'VALIDATION_FAILED');
    return this.bookings.checkInQr(user.id, bookingId);
  }

  @Post('check-in')
  @HttpCode(200)
  @ApiOperation({ operationId: 'checkInCourtBooking', summary: 'Check in with a signed QR token' })
  @ApiBody({ schema: openApiSchema(checkInSchema) })
  checkIn(@Body() body: CheckInDto) {
    return this.bookings.checkInToken(body.token);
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
