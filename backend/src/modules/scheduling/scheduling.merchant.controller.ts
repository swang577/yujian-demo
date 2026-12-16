import { Body, Controller, Get, Inject, Param, Post, Put, Query, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiBody, ApiOperation, ApiQuery, ApiTags } from '@nestjs/swagger';
import { z } from 'zod';
import { ApiException } from '../../core/kernel/http/api.exception';
import { openApiSchema } from '../../core/kernel/http/openapi-schema';
import { CurrentTenant, MerchantAccess, TenantScopedGuard } from '../../core/tenancy/tenancy.guard';
import type { TenantContext } from '../../core/tenancy/tenancy.types';
import { AvailabilityDto, availabilitySchema, BlockDto, blockSchema, ResourceDto, resourceSchema } from './scheduling.dto';
import { SchedulingService } from './scheduling.service';

@ApiTags('scheduling')
@ApiBearerAuth()
@UseGuards(TenantScopedGuard)
@Controller('v1/scheduling')
export class SchedulingMerchantController {
  constructor(@Inject(SchedulingService) private readonly scheduling: SchedulingService) {}

  @Post('resources')
  @MerchantAccess('owner', 'manager')
  @ApiOperation({ operationId: 'createSchedulingResource', summary: 'Create a bookable resource' })
  @ApiBody({ schema: openApiSchema(resourceSchema) })
  createResource(@CurrentTenant() actor: TenantContext, @Body() body: ResourceDto) {
    return this.scheduling.createResource(actor, body);
  }

  @Get('resources')
  @MerchantAccess()
  @ApiOperation({ operationId: 'listSchedulingResources', summary: 'List resources for the merchant' })
  @ApiQuery({ name: 'locationId', required: false })
  @ApiQuery({ name: 'type', required: false })
  listResources(@CurrentTenant() actor: TenantContext, @Query('locationId') locationId?: string, @Query('type') type?: string) {
    return this.scheduling.listResources(actor, locationId, type);
  }

  @Put('resources/:resourceId/availability-rules')
  @MerchantAccess('owner', 'manager')
  @ApiOperation({ operationId: 'replaceAvailabilityRules', summary: 'Replace weekly availability and exceptions' })
  @ApiBody({ schema: openApiSchema(availabilitySchema) })
  replaceAvailability(@CurrentTenant() actor: TenantContext, @Param('resourceId') resourceId: string, @Body() body: AvailabilityDto) {
    if (!z.uuid().safeParse(resourceId).success) throw new ApiException(400, 'VALIDATION_FAILED');
    return this.scheduling.replaceAvailability(actor, resourceId, {
      rules: body.rules.map((rule) => ({ ...rule, effectiveTo: rule.effectiveTo ?? null })),
      exceptions: body.exceptions?.map((exception) => ({
        localDate: exception.localDate,
        closed: exception.closed,
        startLocalTime: exception.startLocalTime ?? null,
        endLocalTime: exception.endLocalTime ?? null,
        reason: exception.reason,
      })),
    });
  }

  @Post('resources/:resourceId/blocks')
  @MerchantAccess('owner', 'manager', 'front_desk', 'coach')
  @ApiOperation({ operationId: 'createSchedulingBlock', summary: 'Block a resource range' })
  @ApiBody({ schema: openApiSchema(blockSchema) })
  createBlock(@CurrentTenant() actor: TenantContext, @Param('resourceId') resourceId: string, @Body() body: BlockDto) {
    if (!z.uuid().safeParse(resourceId).success) throw new ApiException(400, 'VALIDATION_FAILED');
    return this.scheduling.createBlock(actor, resourceId, body);
  }

  @Get('resources/:resourceId/schedule')
  @MerchantAccess()
  @ApiOperation({ operationId: 'getResourceSchedule', summary: 'Read one resource schedule' })
  @ApiQuery({ name: 'from', required: true })
  @ApiQuery({ name: 'to', required: true })
  getSchedule(
    @CurrentTenant() actor: TenantContext,
    @Param('resourceId') resourceId: string,
    @Query('from') from?: string,
    @Query('to') to?: string,
  ) {
    if (!z.uuid().safeParse(resourceId).success) throw new ApiException(400, 'VALIDATION_FAILED');
    return this.scheduling.getSchedule(actor, resourceId, from, to);
  }
}
