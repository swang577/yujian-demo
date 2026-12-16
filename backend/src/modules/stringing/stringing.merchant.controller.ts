import { Body, Controller, Get, Headers, HttpCode, Inject, Param, Patch, Post, Put, Query, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiBody, ApiCreatedResponse, ApiHeader, ApiOkResponse, ApiOperation, ApiQuery, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { openApiSchema } from '../../core/kernel/http/openapi-schema';
import { CurrentTenant, MerchantAccess, TenantScopedGuard } from '../../core/tenancy/tenancy.guard';
import type { TenantContext } from '../../core/tenancy/tenancy.types';
import { StringingCatalogService } from './stringing.catalog.service';
import {
  CollectDto,
  collectSchema,
  ComplaintDto,
  complaintSchema,
  orderListSchema,
  orderViewSchema,
  priceListSchema,
  StaffCancelDto,
  staffCancelSchema,
  StringCreateDto,
  stringCreateSchema,
  StringPatchDto,
  stringPatchSchema,
  stringViewSchema,
  VenueSettingsDto,
  venueSettingsSchema,
  venueViewSchema,
} from './stringing.dto';
import { StringingOrderService } from './stringing.order.service';

const order = { schema: openApiSchema(orderViewSchema) };
const text = { schema: openApiSchema(stringViewSchema) };

@ApiTags('stringing-merchant')
@ApiBearerAuth()
@UseGuards(TenantScopedGuard)
@Throttle({ default: { limit: 600, ttl: 60_000 } })
@Controller('v1/stringing/merchant')
export class StringingMerchantController {
  constructor(
    @Inject(StringingCatalogService) private readonly catalog: StringingCatalogService,
    @Inject(StringingOrderService) private readonly orders: StringingOrderService,
  ) {}

  @Get('locations/:locationId')
  @MerchantAccess('front_desk', 'manager', 'owner')
  @ApiOperation({ operationId: 'getMerchantStringingPriceList', summary: 'Settings and the whole price list' })
  @ApiOkResponse({ schema: openApiSchema(priceListSchema) })
  priceList(@CurrentTenant() actor: TenantContext, @Param('locationId') locationId: string) {
    return this.catalog.priceList(actor, locationId);
  }

  @Put('locations/:locationId')
  @MerchantAccess('manager', 'owner')
  @ApiOperation({ operationId: 'saveStringingVenue', summary: 'Labour fee, turnaround, deadlines and on/off' })
  @ApiBody({ schema: openApiSchema(venueSettingsSchema) })
  @ApiOkResponse({ schema: openApiSchema(venueViewSchema) })
  saveVenue(@CurrentTenant() actor: TenantContext, @Param('locationId') locationId: string, @Body() body: VenueSettingsDto) {
    return this.catalog.saveVenue(actor, locationId, body);
  }

  @Post('locations/:locationId/strings')
  @MerchantAccess('manager', 'owner')
  @ApiOperation({ operationId: 'createStringOption', summary: 'Add a string to the price list' })
  @ApiBody({ schema: openApiSchema(stringCreateSchema) })
  @ApiCreatedResponse(text)
  addString(@CurrentTenant() actor: TenantContext, @Param('locationId') locationId: string, @Body() body: StringCreateDto) {
    return this.catalog.addString(actor, locationId, body);
  }

  @Patch('strings/:stringId')
  @MerchantAccess('manager', 'owner')
  @ApiOperation({ operationId: 'updateStringOption', summary: 'Reprice, change or disable a string' })
  @ApiBody({ schema: openApiSchema(stringPatchSchema) })
  @ApiOkResponse(text)
  updateString(@CurrentTenant() actor: TenantContext, @Param('stringId') stringId: string, @Body() body: StringPatchDto) {
    return this.catalog.updateString(actor, stringId, body);
  }

  @Get('orders')
  @MerchantAccess('front_desk', 'manager', 'owner')
  @ApiOperation({ operationId: 'listStringingQueue', summary: 'The work queue, newest first' })
  @ApiQuery({ name: 'locationId', required: false })
  @ApiQuery({ name: 'status', required: false })
  @ApiQuery({ name: 'overdue', required: false, enum: ['drop_off', 'collection'] })
  @ApiQuery({ name: 'cursor', required: false })
  @ApiQuery({ name: 'limit', required: false })
  @ApiOkResponse({ schema: openApiSchema(orderListSchema) })
  queue(
    @CurrentTenant() actor: TenantContext,
    @Query('locationId') locationId?: string,
    @Query('status') status?: string,
    @Query('overdue') overdue?: string,
    @Query('cursor') cursor?: string,
    @Query('limit') limit?: string,
  ) {
    return this.orders.queue(actor, { locationId, status, overdue, cursor, limit });
  }

  @Get('orders/:stringingOrderId')
  @MerchantAccess('front_desk', 'manager', 'owner')
  @ApiOperation({ operationId: 'getStringingJob', summary: 'One order at the counter' })
  @ApiOkResponse(order)
  get(@CurrentTenant() actor: TenantContext, @Param('stringingOrderId') id: string) {
    return this.orders.staffOrder(actor, id);
  }

  @Post('orders/:stringingOrderId/receive')
  @HttpCode(200)
  @MerchantAccess('front_desk', 'manager', 'owner')
  @ApiOperation({ operationId: 'receiveStringingRacket', summary: 'The racket was dropped off' })
  @ApiOkResponse(order)
  receive(@CurrentTenant() actor: TenantContext, @Param('stringingOrderId') id: string) {
    return this.orders.receive(actor, id);
  }

  @Post('orders/:stringingOrderId/start')
  @HttpCode(200)
  @MerchantAccess('front_desk', 'manager', 'owner')
  @ApiOperation({ operationId: 'startStringing', summary: 'String work starts; the member can no longer cancel' })
  @ApiOkResponse(order)
  start(@CurrentTenant() actor: TenantContext, @Param('stringingOrderId') id: string) {
    return this.orders.start(actor, id);
  }

  @Post('orders/:stringingOrderId/ready')
  @HttpCode(200)
  @MerchantAccess('front_desk', 'manager', 'owner')
  @ApiOperation({ operationId: 'markStringingReady', summary: 'Ready: a pickup code is made and texted' })
  @ApiOkResponse(order)
  ready(@CurrentTenant() actor: TenantContext, @Param('stringingOrderId') id: string) {
    return this.orders.ready(actor, id);
  }

  @Post('orders/:stringingOrderId/collect')
  @HttpCode(200)
  @MerchantAccess('front_desk', 'manager', 'owner')
  @ApiOperation({ operationId: 'collectStringedRacket', summary: 'Hand over against the pickup code' })
  @ApiBody({ schema: openApiSchema(collectSchema) })
  @ApiOkResponse(order)
  collect(@CurrentTenant() actor: TenantContext, @Param('stringingOrderId') id: string, @Body() body: CollectDto) {
    return this.orders.collect(actor, id, body.pickupCode);
  }

  @Post('orders/:stringingOrderId/abandon')
  @HttpCode(200)
  @MerchantAccess('manager', 'owner')
  @ApiOperation({ operationId: 'abandonStringingOrder', summary: 'Close an uncollected order after the collection period' })
  @ApiOkResponse(order)
  abandon(@CurrentTenant() actor: TenantContext, @Param('stringingOrderId') id: string) {
    return this.orders.abandon(actor, id);
  }

  @Post('orders/:stringingOrderId/cancel')
  @HttpCode(200)
  @MerchantAccess('front_desk', 'manager', 'owner')
  @ApiOperation({
    operationId: 'staffCancelStringingOrder',
    summary: 'Cancel; full refund before string work, afterwards only with `waive`',
  })
  @ApiBody({ schema: openApiSchema(staffCancelSchema) })
  @ApiOkResponse(order)
  async cancel(@CurrentTenant() actor: TenantContext, @Param('stringingOrderId') id: string, @Body() body: StaffCancelDto) {
    await this.orders.cancel({ type: 'staff', actor }, id, body);
    return this.orders.staffOrder(actor, id);
  }

  @Post('orders/:stringingOrderId/complaints')
  @HttpCode(200)
  @MerchantAccess('front_desk', 'manager', 'owner')
  @ApiOperation({
    operationId: 'resolveStringingComplaint',
    summary: 'Redo, refund (owner or manager) or reject a complaint about finished work',
  })
  @ApiHeader({ name: 'Idempotency-Key', required: true })
  @ApiBody({ schema: openApiSchema(complaintSchema) })
  @ApiOkResponse(order)
  complain(
    @CurrentTenant() actor: TenantContext,
    @Param('stringingOrderId') id: string,
    @Headers('idempotency-key') key: string | undefined,
    @Body() body: ComplaintDto,
  ) {
    return this.orders.complain(actor, id, key, body);
  }
}
