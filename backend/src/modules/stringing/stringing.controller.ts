import { Body, Controller, Get, Headers, HttpCode, Inject, Param, Post, Query, Res } from '@nestjs/common';
import { ApiBearerAuth, ApiBody, ApiCreatedResponse, ApiHeader, ApiOkResponse, ApiOperation, ApiQuery, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import type { Response } from 'express';
import { z } from 'zod';
import { CurrentUser, Public, type AuthenticatedUser } from '../../core/kernel/auth/decorators';
import { openApiSchema } from '../../core/kernel/http/openapi-schema';
import { StringingCatalogService } from './stringing.catalog.service';
import {
  MemberCancelDto,
  memberCancelSchema,
  OrderCreateDto,
  orderCreateSchema,
  orderListSchema,
  orderViewSchema,
  priceListSchema,
  venueViewSchema,
} from './stringing.dto';
import { StringingOrderService } from './stringing.order.service';

@ApiTags('stringing')
@Public()
@Throttle({ default: { limit: 300, ttl: 60_000 } })
@Controller('v1/stringing/venues')
export class StringingPublicController {
  constructor(@Inject(StringingCatalogService) private readonly catalog: StringingCatalogService) {}

  @Get()
  @ApiOperation({ operationId: 'listStringingVenues', summary: 'Venues taking stringing orders' })
  @ApiOkResponse({ schema: openApiSchema(z.object({ items: z.array(venueViewSchema) })) })
  venues() {
    return this.catalog.publicVenues();
  }

  @Get(':locationId')
  @ApiOperation({ operationId: 'getStringingPriceList', summary: 'Strings, tension ranges, labour fee and turnaround' })
  @ApiOkResponse({ schema: openApiSchema(priceListSchema) })
  priceList(@Param('locationId') locationId: string) {
    return this.catalog.publicPriceList(locationId);
  }
}

@ApiTags('stringing')
@ApiBearerAuth()
@Throttle({ default: { limit: 300, ttl: 60_000 } })
@Controller('v1/stringing/orders')
export class StringingController {
  constructor(@Inject(StringingOrderService) private readonly orders: StringingOrderService) {}

  @Post()
  @ApiOperation({
    operationId: 'createStringingOrder',
    summary: 'Order a stringing; pay by member card here, or online with a `stringing` line on POST /v1/orders',
  })
  @ApiHeader({ name: 'Idempotency-Key', required: true })
  @ApiBody({ schema: openApiSchema(orderCreateSchema) })
  @ApiCreatedResponse({ schema: openApiSchema(orderViewSchema) })
  async create(
    @CurrentUser() user: AuthenticatedUser,
    @Headers('idempotency-key') key: string | undefined,
    @Body() body: OrderCreateDto,
    @Res({ passthrough: true }) response: Response,
  ) {
    const result = await this.orders.create(user.id, key, body);
    response.status(result.replayed ? 200 : 201);
    return result.order;
  }

  @Get()
  @ApiOperation({ operationId: 'listMyStringingOrders', summary: 'My stringing orders' })
  @ApiQuery({ name: 'cursor', required: false })
  @ApiQuery({ name: 'limit', required: false })
  @ApiOkResponse({ schema: openApiSchema(orderListSchema) })
  list(@CurrentUser() user: AuthenticatedUser, @Query('cursor') cursor?: string, @Query('limit') limit?: string) {
    return this.orders.listMine(user.id, { cursor, limit });
  }

  @Get(':stringingOrderId')
  @ApiOperation({ operationId: 'getMyStringingOrder', summary: 'One order, with the pickup code once ready' })
  @ApiOkResponse({ schema: openApiSchema(orderViewSchema) })
  get(@CurrentUser() user: AuthenticatedUser, @Param('stringingOrderId') id: string) {
    return this.orders.mine(user.id, id);
  }

  @Post(':stringingOrderId/cancel')
  @HttpCode(200)
  @ApiOperation({ operationId: 'cancelMyStringingOrder', summary: 'Cancel for a full refund before string work starts' })
  @ApiBody({ schema: openApiSchema(memberCancelSchema) })
  @ApiOkResponse({ schema: openApiSchema(orderViewSchema) })
  async cancel(@CurrentUser() user: AuthenticatedUser, @Param('stringingOrderId') id: string, @Body() body: MemberCancelDto) {
    await this.orders.cancel({ type: 'member', userId: user.id }, id, { reason: body.reason });
    return this.orders.mine(user.id, id);
  }
}
