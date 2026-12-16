import { Body, Controller, Get, Headers, HttpCode, Inject, Param, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiBody, ApiHeader, ApiOkResponse, ApiOperation, ApiQuery, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { AllowPendingConsent, CurrentUser, Roles, type AuthenticatedUser } from '../kernel/auth/decorators';
import { AuditLogService } from '../kernel/audit/audit-log.service';
import { ApiException } from '../kernel/http/api.exception';
import { openApiSchema } from '../kernel/http/openapi-schema';
import { AdminSearchDto, adminSearchSchema, RefundDto, adminOrderListSchema, adminRefundItemSchema, adminRefundPageSchema, refundResultSchema, refundSchema } from './commerce.schema';
import { RefundOnItsWay } from './commerce.refund-state';
import { CommerceService } from './commerce.service';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

@ApiTags('commerce')
@ApiBearerAuth()
@AllowPendingConsent()
@Roles('super_admin', 'ops')
@Throttle({ default: { limit: 1000, ttl: 60_000 } })
@Controller('v1/admin/orders')
export class CommerceAdminController {
  constructor(
    @Inject(CommerceService) private readonly commerce: CommerceService,
    @Inject(AuditLogService) private readonly audit: AuditLogService,
  ) {}

  @Post('search')
  @HttpCode(200)
  @ApiOperation({ operationId: 'findAdminOrders', summary: 'Look up orders privately by number or buyer phone' })
  @ApiBody({ schema: openApiSchema(adminSearchSchema) })
  @ApiOkResponse({ schema: openApiSchema(adminOrderListSchema) })
  find(@CurrentUser() user: AuthenticatedUser, @Body() body: AdminSearchDto) {
    return this.commerce.findOrdersForAdmin(user.id, { ...body, limit: String(body.limit ?? 20) });
  }

  @Post(':orderId/refunds')
  @HttpCode(200)
  @ApiOperation({ operationId: 'refundOrder', summary: 'Refund a paid order in whole fen' })
  @ApiHeader({ name: 'Idempotency-Key', required: true })
  @ApiBody({ schema: openApiSchema(refundSchema) })
  @ApiOkResponse({ schema: openApiSchema(refundResultSchema) })
  async refund(
    @CurrentUser() user: AuthenticatedUser,
    @Param('orderId') orderId: string,
    @Headers('idempotency-key') header: string | undefined,
    @Body() body: RefundDto,
  ) {
    const key = header?.trim() ?? '';
    if (!UUID_RE.test(key)) throw new ApiException(400, 'IDEMPOTENCY_KEY_REQUIRED');
    const { lineId, ...money } = body;
    let sent;
    try {
      sent = await this.commerce.refund(user.id, orderId, money, { requestKey: `admin:${user.id}:${key}`, admin: true, lineId });
    } catch (error) {
      if (!(error instanceof RefundOnItsWay)) throw error;
      return { ...(await this.commerce.refundOnItsWay(error)), processing: true as const };
    }
    const { replayed, ...result } = sent;
    if (replayed) return result;
    await this.audit.append({
      actorType: 'admin',
      actorId: user.id,
      action: 'admin.refund_created',
      targetType: 'order',
      targetId: orderId,
      metadata: { refundId: result.refundId, amountFen: result.amountFen },
    });
    return result;
  }
}

@ApiTags('commerce')
@ApiBearerAuth()
@AllowPendingConsent()
@Roles('super_admin', 'ops')
@Throttle({ default: { limit: 1000, ttl: 60_000 } })
@Controller('v1/admin/refunds')
export class CommerceAdminRefundsController {
  constructor(@Inject(CommerceService) private readonly commerce: CommerceService) {}

  @Get()
  @ApiOperation({ operationId: 'listAdminRefunds', summary: 'Refunds, by default the ones not yet with the buyer' })
  @ApiQuery({ name: 'status', required: false, enum: ['pending', 'succeeded', 'failed', 'all'] })
  @ApiQuery({ name: 'alerted', required: false, enum: ['true', 'false'] })
  @ApiQuery({ name: 'cursor', required: false })
  @ApiQuery({ name: 'limit', required: false })
  @ApiOkResponse({ schema: openApiSchema(adminRefundPageSchema) })
  list(
    @Query('status') status?: string,
    @Query('alerted') alerted?: string,
    @Query('cursor') cursor?: string,
    @Query('limit') limit?: string,
  ) {
    return this.commerce.listRefunds({ status, alerted, cursor, limit });
  }

  @Post(':refundId/retry')
  @HttpCode(200)
  @ApiOperation({ operationId: 'retryAdminRefund', summary: 'Send a pending refund now' })
  @ApiOkResponse({ schema: openApiSchema(adminRefundItemSchema) })
  retry(@CurrentUser() user: AuthenticatedUser, @Param('refundId') refundId: string) {
    return this.commerce.retryRefund(user.id, refundId);
  }
}
