import { Body, Controller, Get, HttpCode, Inject, Post, Query, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiBody, ApiOkResponse, ApiOperation, ApiQuery, ApiTags } from '@nestjs/swagger';
import { createZodDto } from 'nestjs-zod';
import { z } from 'zod';
import { ApiException } from '../../core/kernel/http/api.exception';
import { openApiSchema } from '../../core/kernel/http/openapi-schema';
import { CurrentTenant, MerchantAccess, TenantScopedGuard } from '../../core/tenancy/tenancy.guard';
import type { TenantContext } from '../../core/tenancy/tenancy.types';
import { MerchantAlertsService } from './booking-notices.alerts.service';

const querySchema = z.object({
  after: z.coerce.number().int().min(0).default(0),
  limit: z.coerce.number().int().min(1).max(100).default(30),
});

const readSchema = z.object({ upTo: z.number().int().min(0) }).strict();

const alertListSchema = z.object({
  items: z.array(
    z.object({
      seq: z.number().int(),
      kind: z.enum(['new', 'changed', 'cancelled']),
      refType: z.enum(['court_booking', 'lesson_booking', 'class_enrollment']),
      refId: z.uuid(),
      locationName: z.string(),
      itemName: z.string(),
      startsAt: z.string(),
      createdAt: z.string(),
      read: z.boolean(),
    }),
  ),
  unreadCount: z.number().int(),
  unreadNewCount: z.number().int(),
  latestSeq: z.number().int(),
});

class ReadAlertsDto extends createZodDto(readSchema) {}

@ApiTags('booking-notices')
@ApiBearerAuth()
@UseGuards(TenantScopedGuard)
@Controller('v1/booking-notices/merchant/alerts')
export class MerchantAlertsController {
  constructor(@Inject(MerchantAlertsService) private readonly alerts: MerchantAlertsService) {}

  @Get()
  @MerchantAccess('owner', 'manager', 'front_desk')
  @ApiOperation({ operationId: 'listMerchantAlerts', summary: 'Poll booking alerts for this venue' })
  @ApiQuery({ name: 'after', required: false })
  @ApiQuery({ name: 'limit', required: false })
  @ApiOkResponse({ schema: openApiSchema(alertListSchema) })
  list(@CurrentTenant() actor: TenantContext, @Query('after') after?: string, @Query('limit') limit?: string) {
    const query = querySchema.safeParse({ after: after || undefined, limit: limit || undefined });
    if (!query.success) throw new ApiException(400, 'VALIDATION_FAILED');
    return this.alerts.list(actor, query.data.after, query.data.limit);
  }

  @Post('read')
  @HttpCode(200)
  @MerchantAccess('owner', 'manager', 'front_desk')
  @ApiOperation({ operationId: 'markMerchantAlertsRead', summary: 'Mark alerts read up to a sequence number' })
  @ApiBody({ schema: openApiSchema(readSchema) })
  @ApiOkResponse({ schema: openApiSchema(z.object({ unreadCount: z.number().int() })) })
  read(@CurrentTenant() actor: TenantContext, @Body() body: ReadAlertsDto) {
    return this.alerts.markRead(actor, body.upTo);
  }
}
