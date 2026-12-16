import { Body, Controller, Delete, Get, Headers, HttpCode, Inject, Param, Post, Put, Query, Res } from '@nestjs/common';
import { ApiBearerAuth, ApiBody, ApiCreatedResponse, ApiHeader, ApiOkResponse, ApiOperation, ApiQuery, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import type { Response } from 'express';
import { z } from 'zod';
import { CurrentUser, Public, type AuthenticatedUser } from '../../core/kernel/auth/decorators';
import { openApiSchema } from '../../core/kernel/http/openapi-schema';
import { ShopBuyerService } from './shop.buyer.service';
import { ShopCatalogService } from './shop.catalog.service';
import {
  AddressDto,
  addressSchema,
  addressViewSchema,
  CartItemDto,
  cartItemSchema,
  cartViewSchema,
  CheckoutDto,
  CheckoutPreviewDto,
  checkoutPreviewSchema,
  checkoutSchema,
  listingDetailSchema,
  listingListSchema,
  locationViewSchema,
  previewSchema,
  ReturnDto,
  returnSchema,
  returnViewSchema,
  settingsSchema,
  shopOrderListSchema,
  shopOrderSchema,
} from './shop.dto';
import { ShopFulfilmentService } from './shop.fulfilment.service';

function one(value: string | string[] | undefined): string | undefined {
  return Array.isArray(value) ? value[0] : value;
}

const okList = (schema: z.ZodType) => ({ schema: openApiSchema(z.object({ items: z.array(schema) })) });

@ApiTags('shop')
@Public()
@Throttle({ default: { limit: 300, ttl: 60_000 } })
@Controller('v1/shop')
export class ShopPublicController {
  constructor(@Inject(ShopCatalogService) private readonly catalog: ShopCatalogService) {}

  @Get('listings')
  @ApiOperation({ operationId: 'listShopListings', summary: 'Published listings' })
  @ApiQuery({ name: 'q', required: false })
  @ApiQuery({ name: 'sportId', required: false })
  @ApiQuery({ name: 'categoryCode', required: false })
  @ApiQuery({ name: 'productId', required: false })
  @ApiQuery({ name: 'cursor', required: false })
  @ApiQuery({ name: 'limit', required: false })
  @ApiOkResponse({ schema: openApiSchema(listingListSchema) })
  list(
    @Query('q') q?: string,
    @Query('sportId') sportId?: string,
    @Query('categoryCode') categoryCode?: string,
    @Query('productId') productId?: string,
    @Query('cursor') cursor?: string,
    @Query('limit') limit?: string,
  ) {
    return this.catalog.browse({ q, sportId, categoryCode, productId, cursor, limit });
  }

  @Get('listings/:listingId')
  @ApiOperation({ operationId: 'getShopListing', summary: 'One published listing' })
  @ApiOkResponse({ schema: openApiSchema(listingDetailSchema) })
  get(@Param('listingId') listingId: string) {
    return this.catalog.listing(listingId);
  }

  @Get('pickup-points')
  @ApiOperation({ operationId: 'listShopPickupPoints', summary: 'Club locations where orders can be collected' })
  @ApiOkResponse(okList(locationViewSchema))
  pickupPoints() {
    return this.catalog.pickupPoints();
  }

  @Get('shipping-policy')
  @ApiOperation({ operationId: 'getShopShippingPolicy', summary: 'Flat shipping fee and free-shipping threshold' })
  @ApiOkResponse({ schema: openApiSchema(settingsSchema) })
  shippingPolicy() {
    return this.catalog.shippingPolicy();
  }
}

@ApiTags('shop')
@ApiBearerAuth()
@Throttle({ default: { limit: 1000, ttl: 60_000 } })
@Controller('v1/shop')
export class ShopController {
  constructor(
    @Inject(ShopBuyerService) private readonly buyers: ShopBuyerService,
    @Inject(ShopFulfilmentService) private readonly fulfilment: ShopFulfilmentService,
  ) {}

  @Get('addresses')
  @ApiOperation({ operationId: 'listShippingAddresses', summary: 'The address book' })
  @ApiOkResponse(okList(addressViewSchema))
  addresses(@CurrentUser() user: AuthenticatedUser) {
    return this.buyers.addresses(user.id);
  }

  @Post('addresses')
  @ApiOperation({ operationId: 'createShippingAddress', summary: 'Save an address' })
  @ApiBody({ schema: openApiSchema(addressSchema) })
  @ApiCreatedResponse({ schema: openApiSchema(addressViewSchema) })
  createAddress(@CurrentUser() user: AuthenticatedUser, @Body() body: AddressDto) {
    return this.buyers.saveAddress(user.id, body);
  }

  @Put('addresses/:addressId')
  @ApiOperation({ operationId: 'replaceShippingAddress', summary: 'Replace an address' })
  @ApiBody({ schema: openApiSchema(addressSchema) })
  @ApiOkResponse({ schema: openApiSchema(addressViewSchema) })
  replaceAddress(@CurrentUser() user: AuthenticatedUser, @Param('addressId') addressId: string, @Body() body: AddressDto) {
    return this.buyers.saveAddress(user.id, body, addressId);
  }

  @Delete('addresses/:addressId')
  @HttpCode(204)
  @ApiOperation({ operationId: 'deleteShippingAddress', summary: 'Delete an address' })
  async deleteAddress(@CurrentUser() user: AuthenticatedUser, @Param('addressId') addressId: string): Promise<void> {
    await this.buyers.removeAddress(user.id, addressId);
  }

  @Get('cart')
  @ApiOperation({ operationId: 'getCart', summary: 'The cart at current prices' })
  @ApiOkResponse({ schema: openApiSchema(cartViewSchema) })
  cart(@CurrentUser() user: AuthenticatedUser) {
    return this.buyers.cart(user.id);
  }

  @Put('cart/items/:listingId')
  @ApiOperation({ operationId: 'setCartItem', summary: 'Set the quantity of one listing' })
  @ApiBody({ schema: openApiSchema(cartItemSchema) })
  @ApiOkResponse({ schema: openApiSchema(cartViewSchema) })
  setItem(@CurrentUser() user: AuthenticatedUser, @Param('listingId') listingId: string, @Body() body: CartItemDto) {
    return this.buyers.setCartItem(user.id, listingId, body.quantity);
  }

  @Delete('cart/items/:listingId')
  @ApiOperation({ operationId: 'removeCartItem', summary: 'Remove one listing' })
  @ApiOkResponse({ schema: openApiSchema(cartViewSchema) })
  removeItem(@CurrentUser() user: AuthenticatedUser, @Param('listingId') listingId: string) {
    return this.buyers.removeCartItem(user.id, listingId);
  }

  @Delete('cart')
  @ApiOperation({ operationId: 'clearCart', summary: 'Empty the cart' })
  @ApiOkResponse({ schema: openApiSchema(cartViewSchema) })
  clear(@CurrentUser() user: AuthenticatedUser) {
    return this.buyers.removeCartItem(user.id);
  }

  @Post('checkout/preview')
  @HttpCode(200)
  @ApiOperation({ operationId: 'previewCheckout', summary: 'Server price of the cart with shipping' })
  @ApiBody({ schema: openApiSchema(checkoutPreviewSchema) })
  @ApiOkResponse({ schema: openApiSchema(previewSchema) })
  preview(@CurrentUser() user: AuthenticatedUser, @Body() body: CheckoutPreviewDto) {
    return this.buyers.preview(user.id, body);
  }

  @Post('checkout')
  @ApiOperation({ operationId: 'checkoutCart', summary: 'Turn the cart into an order and reserve its stock' })
  @ApiHeader({ name: 'Idempotency-Key', required: true })
  @ApiBody({ schema: openApiSchema(checkoutSchema) })
  @ApiCreatedResponse({ schema: openApiSchema(shopOrderSchema) })
  async checkout(
    @CurrentUser() user: AuthenticatedUser,
    @Headers('idempotency-key') key: string | string[] | undefined,
    @Body() body: CheckoutDto,
    @Res({ passthrough: true }) response: Response,
  ) {
    const result = await this.buyers.checkout(user.id, one(key), body);
    response.status(result.replayed ? 200 : 201);
    return result.order;
  }

  @Get('orders')
  @ApiOperation({ operationId: 'listShopOrders', summary: 'My shop orders' })
  @ApiQuery({ name: 'cursor', required: false })
  @ApiQuery({ name: 'limit', required: false })
  @ApiOkResponse({ schema: openApiSchema(shopOrderListSchema) })
  orders(@CurrentUser() user: AuthenticatedUser, @Query('cursor') cursor?: string, @Query('limit') limit?: string) {
    return this.buyers.orders(user.id, { cursor, limit });
  }

  @Get('orders/:shopOrderId')
  @ApiOperation({ operationId: 'getShopOrder', summary: 'One shop order, with its pickup code when ready' })
  @ApiOkResponse({ schema: openApiSchema(shopOrderSchema) })
  order(@CurrentUser() user: AuthenticatedUser, @Param('shopOrderId') id: string) {
    return this.buyers.order(user.id, id);
  }

  @Post('orders/:shopOrderId/cancel')
  @HttpCode(200)
  @ApiOperation({ operationId: 'cancelShopOrder', summary: 'Cancel before shipping or collection; paid orders are refunded' })
  @ApiOkResponse({ schema: openApiSchema(shopOrderSchema) })
  async cancel(@CurrentUser() user: AuthenticatedUser, @Param('shopOrderId') id: string) {
    await this.fulfilment.cancel({ type: 'user', id: user.id }, id);
    return this.buyers.order(user.id, id);
  }

  @Post('orders/:shopOrderId/received')
  @HttpCode(200)
  @ApiOperation({ operationId: 'confirmShopReceipt', summary: 'Confirm a shipped order arrived' })
  @ApiOkResponse({ schema: openApiSchema(shopOrderSchema) })
  async received(@CurrentUser() user: AuthenticatedUser, @Param('shopOrderId') id: string) {
    await this.fulfilment.confirmReceipt(user.id, id);
    return this.buyers.order(user.id, id);
  }

  @Post('orders/:shopOrderId/returns')
  @ApiOperation({ operationId: 'requestShopReturn', summary: 'Ask for a return or an exchange' })
  @ApiHeader({ name: 'Idempotency-Key', required: true })
  @ApiBody({ schema: openApiSchema(returnSchema) })
  @ApiCreatedResponse({ schema: openApiSchema(returnViewSchema) })
  requestReturn(
    @CurrentUser() user: AuthenticatedUser,
    @Param('shopOrderId') id: string,
    @Headers('idempotency-key') key: string | string[] | undefined,
    @Body() body: ReturnDto,
  ) {
    return this.fulfilment.requestReturn(user.id, id, one(key), body);
  }

  @Get('returns')
  @ApiOperation({ operationId: 'listShopReturns', summary: 'My returns and exchanges' })
  @ApiOkResponse(okList(returnViewSchema))
  returns(@CurrentUser() user: AuthenticatedUser) {
    return this.buyers.returns(user.id);
  }

  @Post('returns/:returnId/cancel')
  @HttpCode(200)
  @ApiOperation({ operationId: 'cancelShopReturn', summary: 'Withdraw a request before the goods are received' })
  @ApiOkResponse({ schema: openApiSchema(returnViewSchema) })
  cancelReturn(@CurrentUser() user: AuthenticatedUser, @Param('returnId') id: string) {
    return this.fulfilment.cancelReturn(user.id, id);
  }
}
