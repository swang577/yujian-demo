import { Body, Controller, Get, Headers, HttpCode, Inject, Param, Post, Query, Res, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiBody, ApiHeader, ApiOkResponse, ApiOperation, ApiQuery, ApiTags } from '@nestjs/swagger';
import type { Response } from 'express';
import { z } from 'zod';
import { CurrentUser, type AuthenticatedUser } from '../../core/kernel/auth/decorators';
import { ApiException } from '../../core/kernel/http/api.exception';
import { openApiSchema } from '../../core/kernel/http/openapi-schema';
import { CurrentTenant, MerchantAccess, TenantScopedGuard } from '../../core/tenancy/tenancy.guard';
import type { TenantContext } from '../../core/tenancy/tenancy.types';
import {
  ApprovalDto,
  approvalSchema,
  CheckInDto,
  checkInSchema,
  CourtBookingDto,
  courtBookingSchema,
  CreateGuestDto,
  createGuestSchema,
  daySheetSchema,
  LessonBookingDto,
  lessonBookingSchema,
  OfflinePaymentDto,
  offlinePaymentSchema,
  PackageSaleDto,
  packageSaleSchema,
} from './front-desk.dto';
import { FrontDeskService } from './front-desk.service';

function headerValue(value: string | string[] | undefined): string | undefined {
  const header = Array.isArray(value) ? value[0] : value;
  const trimmed = header?.trim();
  return trimmed ? trimmed : undefined;
}

@ApiTags('front-desk')
@ApiBearerAuth()
@ApiHeader({ name: 'X-Tenant-Id', required: true })
@UseGuards(TenantScopedGuard)
@Controller('v1/front-desk')
export class FrontDeskController {
  constructor(@Inject(FrontDeskService) private readonly desk: FrontDeskService) {}

  @Get('customers/lookup')
  @MerchantAccess('front_desk', 'manager', 'owner')
  @ApiOperation({ operationId: 'lookupFrontDeskCustomer', summary: 'Find a customer by E.164 phone' })
  @ApiQuery({ name: 'phone', required: true, schema: { type: 'string' } })
  lookup(@CurrentTenant() actor: TenantContext, @Query('phone') phone?: string) {
    return this.desk.lookup(actor, phone);
  }

  @Post('guests')
  @MerchantAccess('front_desk', 'manager', 'owner')
  @ApiOperation({ operationId: 'createFrontDeskGuest', summary: 'Create a guest customer from a phone number' })
  @ApiBody({ schema: openApiSchema(createGuestSchema) })
  async createGuest(@CurrentTenant() actor: TenantContext, @Body() body: CreateGuestDto, @Res({ passthrough: true }) response: Response) {
    const guest = await this.desk.createGuest(actor, body);
    response.status(guest.created ? 201 : 200);
    return { id: guest.id, displayName: guest.displayName, phoneLast4: guest.phoneLast4 };
  }

  @Post('court-bookings')
  @MerchantAccess('front_desk', 'manager', 'owner')
  @ApiOperation({ operationId: 'createFrontDeskCourtBooking', summary: 'Hold court slots and open a front desk order' })
  @ApiHeader({ name: 'Idempotency-Key', required: true })
  @ApiBody({ schema: openApiSchema(courtBookingSchema) })
  async bookCourt(
    @CurrentTenant() actor: TenantContext,
    @Headers('idempotency-key') idempotencyKey: string | string[] | undefined,
    @Body() body: CourtBookingDto,
    @Res({ passthrough: true }) response: Response,
  ) {
    const booked = await this.desk.bookCourt(actor, headerValue(idempotencyKey) ?? '', body);
    response.status(booked.replayed ? 200 : 201);
    return { orderId: booked.orderId, payableFen: booked.payableFen, status: booked.status, holdId: booked.holdId };
  }

  @Post('lesson-bookings')
  @MerchantAccess('front_desk', 'manager', 'owner')
  @ApiOperation({ operationId: 'createFrontDeskLessonBooking', summary: 'Hold lesson slots and open a front desk order' })
  @ApiHeader({ name: 'Idempotency-Key', required: true })
  @ApiBody({ schema: openApiSchema(lessonBookingSchema) })
  async bookLesson(
    @CurrentTenant() actor: TenantContext,
    @Headers('idempotency-key') idempotencyKey: string | string[] | undefined,
    @Body() body: LessonBookingDto,
    @Res({ passthrough: true }) response: Response,
  ) {
    const booked = await this.desk.bookLesson(actor, headerValue(idempotencyKey) ?? '', body);
    response.status(booked.replayed ? 200 : 201);
    return { orderId: booked.orderId, payableFen: booked.payableFen, status: booked.status, holdId: booked.holdId };
  }

  @Get('customers/:userId/members')
  @MerchantAccess('front_desk', 'manager', 'owner')
  @ApiOperation({ operationId: 'listFrontDeskCustomerMembers', summary: 'Household members of one customer' })
  customerMembers(@CurrentTenant() actor: TenantContext, @Param('userId') userId: string) {
    return this.desk.customerMembers(actor, userId);
  }

  @Post('package-sales')
  @MerchantAccess('front_desk', 'manager', 'owner')
  @ApiOperation({ operationId: 'createFrontDeskPackageSale', summary: 'Open a front desk order for a class package' })
  @ApiHeader({ name: 'Idempotency-Key', required: true })
  @ApiBody({ schema: openApiSchema(packageSaleSchema) })
  async sellPackage(
    @CurrentTenant() actor: TenantContext,
    @Headers('idempotency-key') idempotencyKey: string | string[] | undefined,
    @Body() body: PackageSaleDto,
    @Res({ passthrough: true }) response: Response,
  ) {
    const sold = await this.desk.sellPackage(actor, headerValue(idempotencyKey) ?? '', body);
    response.status(sold.replayed ? 200 : 201);
    return { orderId: sold.orderId, payableFen: sold.payableFen, status: sold.status };
  }

  @Post('offline-payment-approvals')
  @HttpCode(201)
  @MerchantAccess('manager', 'owner')
  @ApiOperation({ operationId: 'approveFrontDeskOfflinePayment', summary: 'Approve one offline payment above the front desk cap' })
  @ApiBody({ schema: openApiSchema(approvalSchema) })
  approve(@CurrentTenant() actor: TenantContext, @Body() body: ApprovalDto) {
    return this.desk.approveOfflinePayment(actor, body);
  }

  @Post('orders/:orderId/offline-payment')
  @HttpCode(200)
  @MerchantAccess('front_desk', 'manager', 'owner')
  @ApiOperation({ operationId: 'recordFrontDeskOfflinePayment', summary: 'Mark a front desk order paid offline' })
  @ApiHeader({ name: 'X-Manager-Approval-Id', required: false })
  @ApiBody({ schema: openApiSchema(offlinePaymentSchema) })
  pay(
    @CurrentTenant() actor: TenantContext,
    @Param('orderId') orderId: string,
    @Headers('x-manager-approval-id') approvalId: string | string[] | undefined,
    @Body() body: OfflinePaymentDto,
  ) {
    if (!z.uuid().safeParse(orderId).success) throw new ApiException(400, 'VALIDATION_FAILED');
    return this.desk.recordOfflinePayment(actor, orderId, body, headerValue(approvalId));
  }

  @Get('day-sheet')
  @MerchantAccess('front_desk', 'manager', 'owner')
  @ApiOperation({ operationId: 'getFrontDeskDaySheet', summary: 'List booked slots and class sessions for a local date' })
  @ApiQuery({ name: 'date', required: true, schema: { type: 'string', format: 'date' } })
  @ApiOkResponse({ schema: openApiSchema(daySheetSchema) })
  daySheet(@CurrentTenant() actor: TenantContext, @Query('date') date?: string) {
    return this.desk.daySheet(actor, date);
  }

  @Post('check-in')
  @HttpCode(200)
  @MerchantAccess('front_desk', 'manager', 'owner')
  @ApiOperation({ operationId: 'frontDeskCheckIn', summary: 'Check in a court booking, lesson, or class through the owning module' })
  @ApiBody({ schema: openApiSchema(checkInSchema) })
  checkIn(@CurrentTenant() actor: TenantContext, @Body() body: CheckInDto) {
    return this.desk.checkIn(actor, body);
  }
}

@ApiTags('front-desk')
@ApiBearerAuth()
@Controller('v1/front-desk/me')
export class FrontDeskMeController {
  constructor(@Inject(FrontDeskService) private readonly desk: FrontDeskService) {}

  @Get('guest-link-offers')
  @ApiOperation({ operationId: 'listMyGuestLinkOffers', summary: 'List pending guest history links for the signed-in user' })
  list(@CurrentUser() user: AuthenticatedUser) {
    return this.desk.listMyOffers(user.id);
  }

  @Post('guest-link-offers/:offerId/accept')
  @HttpCode(200)
  @ApiOperation({ operationId: 'acceptGuestLinkOffer', summary: 'Link a guest customer to the signed-in user' })
  accept(@CurrentUser() user: AuthenticatedUser, @Param('offerId') offerId: string) {
    return this.desk.acceptOffer(user.id, offerId);
  }

  @Post('guest-link-offers/:offerId/decline')
  @HttpCode(200)
  @ApiOperation({ operationId: 'declineGuestLinkOffer', summary: 'Decline a guest history link' })
  decline(@CurrentUser() user: AuthenticatedUser, @Param('offerId') offerId: string) {
    return this.desk.declineOffer(user.id, offerId);
  }
}
