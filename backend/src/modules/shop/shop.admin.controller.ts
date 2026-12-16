import { Body, Controller, Get, Headers, HttpCode, Inject, Param, Patch, Post, Put, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiBody, ApiCreatedResponse, ApiHeader, ApiOkResponse, ApiOperation, ApiQuery, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { z } from 'zod';
import { AllowPendingConsent, CurrentUser, Roles, type AuthenticatedUser } from '../../core/kernel/auth/decorators';
import { openApiSchema } from '../../core/kernel/http/openapi-schema';
import { ShopCatalogService } from './shop.catalog.service';
import {
  AdjustmentDto,
  adjustmentSchema,
  adminListingSchema,
  adminShopOrderSchema,
  CollectDto,
  collectSchema,
  InspectDto,
  inspectSchema,
  ListingCreateDto,
  listingCreateSchema,
  ListingPatchDto,
  listingPatchSchema,
  LocationDto,
  LocationPatchDto,
  locationPatchSchema,
  locationSchema,
  locationViewSchema,
  ReceiptDto,
  receiptSchema,
  returnViewSchema,
  SettingsDto,
  settingsSchema,
  stockViewSchema,
  TransferDto,
  transferSchema,
} from './shop.dto';
import { ShopFulfilmentService } from './shop.fulfilment.service';

const okList = (schema: z.ZodType) => ({ schema: openApiSchema(z.object({ items: z.array(schema) })) });
const listing = { schema: openApiSchema(adminListingSchema) };
const order = { schema: openApiSchema(adminShopOrderSchema) };
const returned = { schema: openApiSchema(returnViewSchema) };
const stock = { schema: openApiSchema(stockViewSchema) };

@ApiTags('shop-admin')
@ApiBearerAuth()
@AllowPendingConsent()
@Roles('super_admin', 'ops')
@Throttle({ default: { limit: 1000, ttl: 60_000 } })
@Controller('v1/admin/shop')
export class ShopAdminController {
  constructor(
    @Inject(ShopCatalogService) private readonly catalog: ShopCatalogService,
    @Inject(ShopFulfilmentService) private readonly fulfilment: ShopFulfilmentService,
  ) {}

  @Put('settings')
  @ApiOperation({ operationId: 'updateShopSettings', summary: 'Set the shipping fee and free-shipping threshold' })
  @ApiBody({ schema: openApiSchema(settingsSchema) })
  @ApiOkResponse({ schema: openApiSchema(settingsSchema) })
  settings(@CurrentUser() user: AuthenticatedUser, @Body() body: SettingsDto) {
    return this.catalog.updateSettings(user.id, body);
  }

  @Get('locations')
  @ApiOperation({ operationId: 'adminListShopLocations', summary: 'Warehouses and pickup points' })
  @ApiOkResponse(okList(locationViewSchema.extend({ active: z.boolean() })))
  locations() {
    return this.catalog.locations();
  }

  @Post('locations')
  @ApiOperation({ operationId: 'adminCreateShopLocation', summary: 'Add a warehouse or a club pickup point' })
  @ApiBody({ schema: openApiSchema(locationSchema) })
  @ApiCreatedResponse({ schema: openApiSchema(locationViewSchema) })
  createLocation(@CurrentUser() user: AuthenticatedUser, @Body() body: LocationDto) {
    return this.catalog.createLocation(user.id, body);
  }

  @Patch('locations/:locationId')
  @ApiOperation({ operationId: 'adminUpdateShopLocation', summary: 'Rename, reprioritise or switch off a location' })
  @ApiBody({ schema: openApiSchema(locationPatchSchema) })
  @ApiOkResponse({ schema: openApiSchema(locationViewSchema) })
  updateLocation(@CurrentUser() user: AuthenticatedUser, @Param('locationId') id: string, @Body() body: LocationPatchDto) {
    return this.catalog.updateLocation(user.id, id, body);
  }

  @Get('listings')
  @ApiOperation({ operationId: 'adminListShopListings', summary: 'All listings' })
  @ApiQuery({ name: 'status', required: false })
  @ApiQuery({ name: 'limit', required: false })
  @ApiQuery({ name: 'offset', required: false })
  @ApiOkResponse(okList(adminListingSchema))
  listings(@Query('status') status?: string, @Query('limit') limit?: string, @Query('offset') offset?: string) {
    return this.catalog.adminListings({ status, limit, offset });
  }

  @Post('listings')
  @ApiOperation({ operationId: 'adminCreateShopListing', summary: 'Put a variant up as a draft listing' })
  @ApiBody({ schema: openApiSchema(listingCreateSchema) })
  @ApiCreatedResponse(listing)
  createListing(@CurrentUser() user: AuthenticatedUser, @Body() body: ListingCreateDto) {
    return this.catalog.createListing(user.id, body);
  }

  @Patch('listings/:listingId')
  @ApiOperation({ operationId: 'adminPriceShopListing', summary: 'Change the price in fen' })
  @ApiBody({ schema: openApiSchema(listingPatchSchema) })
  @ApiOkResponse(listing)
  priceListing(@CurrentUser() user: AuthenticatedUser, @Param('listingId') id: string, @Body() body: ListingPatchDto) {
    return this.catalog.priceListing(user.id, id, body.priceFen);
  }

  @Post('listings/:listingId/publish')
  @HttpCode(200)
  @ApiOperation({ operationId: 'adminPublishShopListing', summary: 'Publish a listing' })
  @ApiOkResponse(listing)
  publish(@CurrentUser() user: AuthenticatedUser, @Param('listingId') id: string) {
    return this.catalog.publish(user.id, id, true);
  }

  @Post('listings/:listingId/unpublish')
  @HttpCode(200)
  @ApiOperation({ operationId: 'adminUnpublishShopListing', summary: 'Take a listing off sale' })
  @ApiOkResponse(listing)
  unpublish(@CurrentUser() user: AuthenticatedUser, @Param('listingId') id: string) {
    return this.catalog.publish(user.id, id, false);
  }

  @Get('stock')
  @ApiOperation({ operationId: 'adminListShopStock', summary: 'Stock per location and variant' })
  @ApiQuery({ name: 'locationId', required: false })
  @ApiQuery({ name: 'variantId', required: false })
  @ApiQuery({ name: 'limit', required: false })
  @ApiQuery({ name: 'offset', required: false })
  @ApiOkResponse(okList(stockViewSchema))
  stockLevels(
    @Query('locationId') locationId?: string,
    @Query('variantId') variantId?: string,
    @Query('limit') limit?: string,
    @Query('offset') offset?: string,
  ) {
    return this.catalog.stock({ locationId, variantId, limit, offset });
  }

  @Get('stock/movements')
  @ApiOperation({ operationId: 'adminListShopStockMovements', summary: 'The append-only stock ledger' })
  @ApiQuery({ name: 'locationId', required: false })
  @ApiQuery({ name: 'variantId', required: false })
  @ApiQuery({ name: 'cursor', required: false })
  @ApiQuery({ name: 'limit', required: false })
  movements(
    @Query('locationId') locationId?: string,
    @Query('variantId') variantId?: string,
    @Query('cursor') cursor?: string,
    @Query('limit') limit?: string,
  ) {
    return this.catalog.movements({ locationId, variantId, cursor, limit });
  }

  @Post('stock/receipts')
  @HttpCode(200)
  @ApiOperation({ operationId: 'adminReceiveShopStock', summary: 'Book goods in' })
  @ApiHeader({ name: 'Idempotency-Key', required: true })
  @ApiBody({ schema: openApiSchema(receiptSchema) })
  @ApiOkResponse(stock)
  receive(@CurrentUser() user: AuthenticatedUser, @Headers('idempotency-key') key: string | undefined, @Body() body: ReceiptDto) {
    return this.catalog.receive(user.id, key, body);
  }

  @Post('stock/adjustments')
  @HttpCode(200)
  @ApiOperation({ operationId: 'adminAdjustShopStock', summary: 'Correct stock with a note' })
  @ApiHeader({ name: 'Idempotency-Key', required: true })
  @ApiBody({ schema: openApiSchema(adjustmentSchema) })
  @ApiOkResponse(stock)
  adjust(@CurrentUser() user: AuthenticatedUser, @Headers('idempotency-key') key: string | undefined, @Body() body: AdjustmentDto) {
    return this.catalog.adjust(user.id, key, body);
  }

  @Post('stock/transfers')
  @HttpCode(200)
  @ApiOperation({ operationId: 'adminTransferShopStock', summary: 'Move stock between locations' })
  @ApiHeader({ name: 'Idempotency-Key', required: true })
  @ApiBody({ schema: openApiSchema(transferSchema) })
  @ApiOkResponse({ schema: openApiSchema(z.object({ from: stockViewSchema, to: stockViewSchema })) })
  transfer(@CurrentUser() user: AuthenticatedUser, @Headers('idempotency-key') key: string | undefined, @Body() body: TransferDto) {
    return this.catalog.transfer(user.id, key, body);
  }

  @Get('orders')
  @ApiOperation({ operationId: 'adminListShopOrders', summary: 'Fulfilment queue' })
  @ApiQuery({ name: 'status', required: false })
  @ApiQuery({ name: 'cursor', required: false })
  @ApiQuery({ name: 'limit', required: false })
  @ApiOkResponse({ schema: openApiSchema(z.object({ items: z.array(adminShopOrderSchema), nextCursor: z.string().nullable() })) })
  orders(@Query('status') status?: string, @Query('cursor') cursor?: string, @Query('limit') limit?: string) {
    return this.fulfilment.adminOrders({ status, cursor, limit });
  }

  @Get('orders/:shopOrderId')
  @ApiOperation({ operationId: 'adminGetShopOrder', summary: 'One order with its shipping address (audited)' })
  @ApiOkResponse(order)
  order(@CurrentUser() user: AuthenticatedUser, @Param('shopOrderId') id: string) {
    return this.fulfilment.adminOrder(user.id, id);
  }

  @Post('orders/:shopOrderId/pick')
  @HttpCode(200)
  @ApiOperation({ operationId: 'adminPickShopOrder', summary: 'Start picking a paid order' })
  @ApiOkResponse(order)
  pick(@CurrentUser() user: AuthenticatedUser, @Param('shopOrderId') id: string) {
    return this.fulfilment.pick(user.id, id);
  }

  @Post('orders/:shopOrderId/ship')
  @HttpCode(200)
  @ApiOperation({ operationId: 'adminShipShopOrder', summary: 'Hand a picked order to the courier' })
  @ApiOkResponse(order)
  ship(@CurrentUser() user: AuthenticatedUser, @Param('shopOrderId') id: string) {
    return this.fulfilment.ship(user.id, id);
  }

  @Post('orders/:shopOrderId/ready')
  @HttpCode(200)
  @ApiOperation({ operationId: 'adminReadyShopOrder', summary: 'Mark a picked order ready for pickup' })
  @ApiOkResponse(order)
  ready(@CurrentUser() user: AuthenticatedUser, @Param('shopOrderId') id: string) {
    return this.fulfilment.ready(user.id, id);
  }

  @Post('orders/:shopOrderId/collect')
  @HttpCode(200)
  @ApiOperation({ operationId: 'adminCollectShopOrder', summary: 'Hand over against the pickup code' })
  @ApiBody({ schema: openApiSchema(collectSchema) })
  @ApiOkResponse(order)
  collect(@CurrentUser() user: AuthenticatedUser, @Param('shopOrderId') id: string, @Body() body: CollectDto) {
    return this.fulfilment.collect(user.id, id, body.pickupCode);
  }

  @Post('orders/:shopOrderId/deliver')
  @HttpCode(200)
  @ApiOperation({ operationId: 'adminDeliverShopOrder', summary: 'Record that a shipped order arrived' })
  @ApiOkResponse(order)
  deliver(@CurrentUser() user: AuthenticatedUser, @Param('shopOrderId') id: string) {
    return this.fulfilment.deliver(user.id, id);
  }

  @Post('orders/:shopOrderId/cancel')
  @HttpCode(200)
  @ApiOperation({ operationId: 'adminCancelShopOrder', summary: 'Cancel before shipping and refund, or finish a stuck refund' })
  @ApiOkResponse(order)
  async cancel(@CurrentUser() user: AuthenticatedUser, @Param('shopOrderId') id: string) {
    await this.fulfilment.cancel({ type: 'admin', id: user.id }, id);
    return this.fulfilment.adminOrder(user.id, id);
  }

  @Get('returns')
  @ApiOperation({ operationId: 'adminListShopReturns', summary: 'Returns and exchanges' })
  @ApiQuery({ name: 'status', required: false })
  @ApiQuery({ name: 'limit', required: false })
  @ApiOkResponse(okList(returnViewSchema))
  returns(@Query('status') status?: string, @Query('limit') limit?: string) {
    return this.fulfilment.adminReturns({ status, limit });
  }

  @Post('returns/:returnId/receive')
  @HttpCode(200)
  @ApiOperation({ operationId: 'adminReceiveShopReturn', summary: 'Book the returned goods as arrived' })
  @ApiOkResponse(returned)
  receiveReturn(@CurrentUser() user: AuthenticatedUser, @Param('returnId') id: string) {
    return this.fulfilment.receiveReturn(user.id, id);
  }

  @Post('returns/:returnId/inspect')
  @HttpCode(200)
  @ApiOperation({ operationId: 'adminInspectShopReturn', summary: 'Accept, turn into a refund, or reject' })
  @ApiBody({ schema: openApiSchema(inspectSchema) })
  @ApiOkResponse(returned)
  inspect(@CurrentUser() user: AuthenticatedUser, @Param('returnId') id: string, @Body() body: InspectDto) {
    return this.fulfilment.inspect(user.id, id, body);
  }
}
