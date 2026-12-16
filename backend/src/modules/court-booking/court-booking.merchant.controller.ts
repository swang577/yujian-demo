import { Body, Controller, HttpCode, Inject, Param, Post, Put, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiBody, ApiHeader, ApiOperation, ApiTags } from '@nestjs/swagger';
import { z } from 'zod';
import { ApiException } from '../../core/kernel/http/api.exception';
import { openApiSchema } from '../../core/kernel/http/openapi-schema';
import { CurrentTenant, MerchantAccess, TenantScopedGuard } from '../../core/tenancy/tenancy.guard';
import type { TenantContext } from '../../core/tenancy/tenancy.types';
import { ReasonDto, reasonSchema } from '../scheduling/booking.dto';
import { OverrideDto, overrideSchema, PricingDto, pricingSchema } from './court-booking.dto';
import { CourtBookingService } from './court-booking.service';

@ApiTags('court-booking')
@ApiBearerAuth()
@ApiHeader({ name: 'X-Tenant-Id', required: true })
@UseGuards(TenantScopedGuard)
@Controller('v1/court-booking')
export class CourtBookingMerchantController {
  constructor(@Inject(CourtBookingService) private readonly bookings: CourtBookingService) {}

  @Put('locations/:locationId/pricing')
  @MerchantAccess('owner', 'manager')
  @ApiOperation({ operationId: 'saveCourtBookingPricing', summary: 'Save venue court pricing' })
  @ApiBody({ schema: openApiSchema(pricingSchema) })
  savePricing(@CurrentTenant() actor: TenantContext, @Param('locationId') locationId: string, @Body() body: PricingDto) {
    if (!z.uuid().safeParse(locationId).success) throw new ApiException(400, 'VALIDATION_FAILED');
    return this.bookings.savePricing(actor, locationId, body);
  }

  @Post('bookings/:bookingId/check-in')
  @HttpCode(200)
  @MerchantAccess('front_desk', 'manager', 'owner')
  @ApiOperation({ operationId: 'staffCheckInCourtBooking', summary: 'Check in a booking at the desk' })
  staffCheckIn(@CurrentTenant() actor: TenantContext, @Param('bookingId') bookingId: string) {
    if (!z.uuid().safeParse(bookingId).success) throw new ApiException(400, 'VALIDATION_FAILED');
    return this.bookings.staffCheckIn(actor, bookingId);
  }

  @Post('bookings/:bookingId/check-in/override')
  @HttpCode(200)
  @MerchantAccess('front_desk', 'manager', 'owner')
  @ApiOperation({ operationId: 'overrideCourtBookingCheckIn', summary: 'Check in outside the window with a reason' })
  @ApiBody({ schema: openApiSchema(overrideSchema) })
  override(@CurrentTenant() actor: TenantContext, @Param('bookingId') bookingId: string, @Body() body: OverrideDto) {
    if (!z.uuid().safeParse(bookingId).success) throw new ApiException(400, 'VALIDATION_FAILED');
    return this.bookings.overrideCheckIn(actor, bookingId, body.reason);
  }

  @Post('bookings/:bookingId/waive')
  @HttpCode(200)
  @MerchantAccess('front_desk', 'manager', 'owner')
  @ApiOperation({ operationId: 'waiveCourtBookingForfeit', summary: 'Forgive a late cancel or no-show with a reason' })
  @ApiBody({ schema: openApiSchema(reasonSchema) })
  waive(@CurrentTenant() actor: TenantContext, @Param('bookingId') bookingId: string, @Body() body: ReasonDto) {
    if (!z.uuid().safeParse(bookingId).success) throw new ApiException(400, 'VALIDATION_FAILED');
    return this.bookings.waive(actor, bookingId, body.reason);
  }
}
