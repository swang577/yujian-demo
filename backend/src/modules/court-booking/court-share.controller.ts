import { Body, Controller, Get, Headers, HttpCode, Inject, Param, Post } from '@nestjs/common';
import { ApiBearerAuth, ApiBody, ApiHeader, ApiOperation, ApiTags } from '@nestjs/swagger';
import { z } from 'zod';
import { CurrentUser, Public, type AuthenticatedUser } from '../../core/kernel/auth/decorators';
import { ApiException } from '../../core/kernel/http/api.exception';
import { openApiSchema } from '../../core/kernel/http/openapi-schema';
import { BuyDto, buySchema, JoinDto, joinSchema, leaveSchema, ListingDto, listingSchema, OpenSharingDto, openSharingSchema } from './court-share.dto';
import { CourtShareService } from './court-share.service';

@ApiTags('court-booking')
@ApiBearerAuth()
@Controller('v1/court-booking')
export class CourtShareController {
  constructor(@Inject(CourtShareService) private readonly shares: CourtShareService) {}

  @Get('venues/:locationId/open-shares')
  @Public()
  @ApiOperation({ operationId: 'listOpenCourtShares', summary: 'Bookings with places open to join' })
  openShares(@Param('locationId') locationId: string) {
    return this.shares.browseSharing(uuid(locationId));
  }

  @Get('venues/:locationId/listings')
  @Public()
  @ApiOperation({ operationId: 'listCourtBookingListings', summary: 'Bookings offered for transfer' })
  listings(@Param('locationId') locationId: string) {
    return this.shares.browseListings(uuid(locationId));
  }

  @Get('shares/mine')
  @ApiOperation({ operationId: 'listMyCourtShares', summary: 'Places and transfers the caller paid or is paying for' })
  mine(@CurrentUser() user: AuthenticatedUser) {
    return this.shares.mine(user.id);
  }

  @Post('shares/:shareId/leave')
  @HttpCode(200)
  @ApiOperation({ operationId: 'leaveCourtShare', summary: 'Give up a place, or an unpaid purchase' })
  @ApiBody({ schema: openApiSchema(leaveSchema), required: false })
  leave(@CurrentUser() user: AuthenticatedUser, @Param('shareId') shareId: string, @Body() body: unknown) {
    const parsed = leaveSchema.safeParse(body ?? {});
    if (!parsed.success) throw new ApiException(400, 'VALIDATION_FAILED');
    return this.shares.leave(user.id, uuid(shareId), parsed.data.acknowledgeForfeit === true);
  }

  @Get('bookings/:bookingId/sharing')
  @ApiOperation({ operationId: 'getCourtBookingSharing', summary: 'Places, returns and listing of one booking' })
  @ApiHeader({ name: 'X-Tenant-Id', required: false })
  sharing(@CurrentUser() user: AuthenticatedUser, @Param('bookingId') bookingId: string, @Headers('x-tenant-id') tenant?: string) {
    return this.shares.sharing(user.id, uuid(bookingId), tenant?.trim() ? uuid(tenant.trim()) : undefined);
  }

  @Post('bookings/:bookingId/sharing')
  @HttpCode(200)
  @ApiOperation({ operationId: 'openCourtBookingSharing', summary: 'Open spare places on a paid booking' })
  @ApiBody({ schema: openApiSchema(openSharingSchema) })
  open(@CurrentUser() user: AuthenticatedUser, @Param('bookingId') bookingId: string, @Body() body: OpenSharingDto) {
    return this.shares.openSharing(user.id, uuid(bookingId), body);
  }

  @Post('bookings/:bookingId/sharing/close')
  @HttpCode(200)
  @ApiOperation({ operationId: 'closeCourtBookingSharing', summary: 'Stop new joins; places already taken stay' })
  close(@CurrentUser() user: AuthenticatedUser, @Param('bookingId') bookingId: string) {
    return this.shares.closeSharing(user.id, uuid(bookingId));
  }

  @Post('bookings/:bookingId/join')
  @ApiOperation({ operationId: 'joinCourtBooking', summary: 'Take an open place and pay its share' })
  @ApiHeader({ name: 'Idempotency-Key', required: true })
  @ApiBody({ schema: openApiSchema(joinSchema) })
  join(
    @CurrentUser() user: AuthenticatedUser,
    @Param('bookingId') bookingId: string,
    @Body() body: JoinDto,
    @Headers('idempotency-key') key?: string,
  ) {
    return this.shares.join(user.id, uuid(bookingId), key ?? '', body);
  }

  @Post('bookings/:bookingId/listing')
  @HttpCode(200)
  @ApiOperation({ operationId: 'listCourtBookingForTransfer', summary: 'Offer a booking at no more than was paid' })
  @ApiBody({ schema: openApiSchema(listingSchema) })
  list(@CurrentUser() user: AuthenticatedUser, @Param('bookingId') bookingId: string, @Body() body: ListingDto) {
    return this.shares.list(user.id, uuid(bookingId), body.priceFen);
  }

  @Post('bookings/:bookingId/listing/withdraw')
  @HttpCode(200)
  @ApiOperation({ operationId: 'withdrawCourtBookingListing', summary: 'Take a booking off sale' })
  withdraw(@CurrentUser() user: AuthenticatedUser, @Param('bookingId') bookingId: string) {
    return this.shares.withdraw(user.id, uuid(bookingId));
  }

  @Post('bookings/:bookingId/listing/buy')
  @ApiOperation({ operationId: 'buyCourtBooking', summary: 'Buy a listed booking' })
  @ApiHeader({ name: 'Idempotency-Key', required: true })
  @ApiBody({ schema: openApiSchema(buySchema) })
  buy(
    @CurrentUser() user: AuthenticatedUser,
    @Param('bookingId') bookingId: string,
    @Body() body: BuyDto,
    @Headers('idempotency-key') key?: string,
  ) {
    return this.shares.buy(user.id, uuid(bookingId), key ?? '', body);
  }
}

function uuid(value: string): string {
  if (!z.uuid().safeParse(value).success) throw new ApiException(400, 'VALIDATION_FAILED');
  return value;
}
