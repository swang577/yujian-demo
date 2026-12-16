import { Body, Controller, Get, HttpCode, Inject, Param, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiBody, ApiOkResponse, ApiOperation, ApiQuery, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { z } from 'zod';
import { AllowPendingConsent, CurrentUser, Roles, type AuthenticatedUser } from '../../core/kernel/auth/decorators';
import { openApiSchema } from '../../core/kernel/http/openapi-schema';
import { StringingCatalogService } from './stringing.catalog.service';
import {
  orderListSchema,
  orderViewSchema,
  PlatformCancelDto,
  platformCancelSchema,
  SuspendDto,
  suspendSchema,
  venueViewSchema,
} from './stringing.dto';
import { StringingOrderService } from './stringing.order.service';

@ApiTags('stringing-admin')
@ApiBearerAuth()
@AllowPendingConsent()
@Roles('super_admin', 'ops')
@Throttle({ default: { limit: 1000, ttl: 60_000 } })
@Controller('v1/admin/stringing')
export class StringingAdminController {
  constructor(
    @Inject(StringingCatalogService) private readonly catalog: StringingCatalogService,
    @Inject(StringingOrderService) private readonly orders: StringingOrderService,
  ) {}

  @Get('venues')
  @ApiOperation({ operationId: 'adminListStringingVenues', summary: 'Every venue offering stringing' })
  @ApiQuery({ name: 'tenantId', required: false })
  @ApiOkResponse({ schema: openApiSchema(z.object({ items: z.array(venueViewSchema) })) })
  venues(@Query('tenantId') tenantId?: string) {
    return this.catalog.platformVenues(tenantId);
  }

  @Post('venues/:locationId/suspension')
  @HttpCode(200)
  @ApiOperation({ operationId: 'adminSuspendStringingVenue', summary: 'Stop or allow new orders at a venue' })
  @ApiBody({ schema: openApiSchema(suspendSchema) })
  @ApiOkResponse({ schema: openApiSchema(venueViewSchema) })
  suspend(@CurrentUser() user: AuthenticatedUser, @Param('locationId') locationId: string, @Body() body: SuspendDto) {
    return this.catalog.suspend(user.id, locationId, body);
  }

  @Get('orders')
  @ApiOperation({ operationId: 'adminListStringingOrders', summary: 'Orders across venues' })
  @ApiQuery({ name: 'tenantId', required: false })
  @ApiQuery({ name: 'status', required: false })
  @ApiQuery({ name: 'cursor', required: false })
  @ApiQuery({ name: 'limit', required: false })
  @ApiOkResponse({ schema: openApiSchema(orderListSchema) })
  list(
    @Query('tenantId') tenantId?: string,
    @Query('status') status?: string,
    @Query('cursor') cursor?: string,
    @Query('limit') limit?: string,
  ) {
    return this.orders.platformOrders({ tenantId, status, cursor, limit });
  }

  @Post('orders/:stringingOrderId/cancel')
  @HttpCode(200)
  @ApiOperation({ operationId: 'adminCancelStringingOrder', summary: 'Cancel an unfinished order with a full refund' })
  @ApiBody({ schema: openApiSchema(platformCancelSchema) })
  @ApiOkResponse({ schema: openApiSchema(orderViewSchema) })
  async cancel(@CurrentUser() user: AuthenticatedUser, @Param('stringingOrderId') id: string, @Body() body: PlatformCancelDto) {
    await this.orders.cancel({ type: 'platform', userId: user.id }, id, { reason: body.reason, waive: true });
    return this.orders.platformOrder(id);
  }
}
