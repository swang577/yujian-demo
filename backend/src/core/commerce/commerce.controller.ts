import { Body, Controller, Get, Headers, HttpCode, Inject, Param, Post, Query, Res } from '@nestjs/common';
import { ApiBearerAuth, ApiBody, ApiCreatedResponse, ApiHeader, ApiOkResponse, ApiOperation, ApiQuery, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import type { Response } from 'express';
import { CurrentUser, type AuthenticatedUser } from '../kernel/auth/decorators';
import { openApiSchema } from '../kernel/http/openapi-schema';
import { CommerceService } from './commerce.service';
import { CreateOrderDto, CreatePaymentDto, createOrderSchema, createPaymentSchema, orderListSchema, orderSchema, paymentSchema } from './commerce.schema';

function headerValue(value: string | string[] | undefined): string | undefined {
  return Array.isArray(value) ? value[0] : value;
}

@ApiTags('commerce')
@ApiBearerAuth()
@Throttle({ default: { limit: 1000, ttl: 60_000 } })
@Controller('v1/orders')
export class CommerceController {
  constructor(@Inject(CommerceService) private readonly commerce: CommerceService) {}

  @Post()
  @ApiOperation({ operationId: 'createOrder', summary: 'Create an order from registered checkout lines' })
  @ApiHeader({ name: 'Idempotency-Key', required: true })
  @ApiBody({ schema: openApiSchema(createOrderSchema) })
  @ApiCreatedResponse({ schema: openApiSchema(orderSchema) })
  async create(
    @CurrentUser() user: AuthenticatedUser,
    @Headers('idempotency-key') idempotencyKey: string | string[] | undefined,
    @Body() body: CreateOrderDto,
    @Res({ passthrough: true }) response: Response,
  ) {
    const result = await this.commerce.createOrder(user.id, headerValue(idempotencyKey) ?? '', body);
    response.status(result.replayed ? 200 : 201);
    return result.order;
  }

  @Get()
  @ApiOperation({ operationId: 'listOrders', summary: 'List the signed-in buyer orders' })
  @ApiQuery({ name: 'status', required: false })
  @ApiQuery({ name: 'displayStatusKey', required: false })
  @ApiQuery({ name: 'cursor', required: false })
  @ApiQuery({ name: 'limit', required: false })
  @ApiOkResponse({ schema: openApiSchema(orderListSchema) })
  list(
    @CurrentUser() user: AuthenticatedUser,
    @Query('status') status?: string,
    @Query('displayStatusKey') displayStatusKey?: string,
    @Query('cursor') cursor?: string,
    @Query('limit') limit?: string,
  ) {
    return this.commerce.listOrders(user.id, { status, displayStatusKey, cursor, limit });
  }

  @Get(':orderId')
  @ApiOperation({ operationId: 'getOrder', summary: 'Read one order' })
  @ApiOkResponse({ schema: openApiSchema(orderSchema) })
  get(@CurrentUser() user: AuthenticatedUser, @Param('orderId') orderId: string) {
    return this.commerce.getOrder(user, orderId);
  }

  @Post(':orderId/cancel')
  @HttpCode(200)
  @ApiOperation({ operationId: 'cancelOrder', summary: 'Cancel an unpaid order and release holds' })
  @ApiOkResponse({ schema: openApiSchema(orderSchema) })
  cancel(@CurrentUser() user: AuthenticatedUser, @Param('orderId') orderId: string) {
    return this.commerce.cancelOrder(user.id, orderId);
  }

  @Post(':orderId/payments')
  @ApiOperation({ operationId: 'createPayment', summary: 'Create a payment intent for an order' })
  @ApiHeader({ name: 'Idempotency-Key', required: true })
  @ApiBody({ schema: openApiSchema(createPaymentSchema) })
  @ApiCreatedResponse({ schema: openApiSchema(paymentSchema) })
  async pay(
    @CurrentUser() user: AuthenticatedUser,
    @Param('orderId') orderId: string,
    @Headers('idempotency-key') idempotencyKey: string | string[] | undefined,
    @Body() body: CreatePaymentDto,
    @Res({ passthrough: true }) response: Response,
  ) {
    const result = await this.commerce.createPayment(user.id, orderId, headerValue(idempotencyKey) ?? '', body);
    response.status(result.replayed ? 200 : 201);
    return result.payment;
  }
}
