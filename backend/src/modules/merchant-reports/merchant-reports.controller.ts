import { Controller, Get, Header, Inject, Query, Res, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiHeader, ApiOperation, ApiProduces, ApiQuery, ApiTags } from '@nestjs/swagger';
import type { Response } from 'express';
import { MerchantAccess, TenantScopedGuard, CurrentTenant } from '../../core/tenancy/tenancy.guard';
import type { TenantContext } from '../../core/tenancy/tenancy.types';
import { MerchantReportsService } from './merchant-reports.service';

@ApiTags('merchant-reports')
@ApiBearerAuth()
@ApiHeader({ name: 'X-Tenant-Id', required: true })
@UseGuards(TenantScopedGuard)
@Controller('v1/merchant-reports')
export class MerchantReportsController {
  constructor(@Inject(MerchantReportsService) private readonly reports: MerchantReportsService) {}

  @Get('revenue')
  @MerchantAccess('owner', 'manager', 'front_desk')
  @ApiOperation({ operationId: 'getMerchantRevenue', summary: 'Revenue by Shanghai business date and source' })
  @ApiQuery({ name: 'from', required: true, schema: { type: 'string', format: 'date' } })
  @ApiQuery({ name: 'to', required: true, schema: { type: 'string', format: 'date' } })
  @ApiQuery({ name: 'granularity', required: false, schema: { type: 'string', enum: ['day'] } })
  revenue(
    @CurrentTenant() actor: TenantContext,
    @Query('from') from?: string,
    @Query('to') to?: string,
    @Query('granularity') granularity?: string,
  ) {
    return this.reports.revenue(actor, from, to, granularity);
  }

  @Get('utilization/heatmap')
  @MerchantAccess('owner', 'manager', 'front_desk', 'coach')
  @ApiOperation({ operationId: 'getMerchantUtilizationHeatmap', summary: 'Booked hours over available hours by resource and local hour' })
  @ApiQuery({ name: 'from', required: true, schema: { type: 'string', format: 'date' } })
  @ApiQuery({ name: 'to', required: true, schema: { type: 'string', format: 'date' } })
  @ApiQuery({ name: 'locationId', required: false, schema: { type: 'string', format: 'uuid' } })
  heatmap(
    @CurrentTenant() actor: TenantContext,
    @Query('from') from?: string,
    @Query('to') to?: string,
    @Query('locationId') locationId?: string,
  ) {
    return this.reports.heatmap(actor, from, to, locationId);
  }

  @Get('attendance')
  @MerchantAccess('owner', 'manager', 'front_desk', 'coach')
  @ApiOperation({ operationId: 'getMerchantAttendance', summary: 'Checked-in members versus enrollments' })
  @ApiQuery({ name: 'from', required: true, schema: { type: 'string', format: 'date' } })
  @ApiQuery({ name: 'to', required: true, schema: { type: 'string', format: 'date' } })
  attendance(@CurrentTenant() actor: TenantContext, @Query('from') from?: string, @Query('to') to?: string) {
    return this.reports.attendance(actor, from, to);
  }

  @Get('package-liability')
  @MerchantAccess('owner', 'manager', 'front_desk')
  @ApiOperation({ operationId: 'getMerchantPackageLiability', summary: 'Unused sessions on active member packages' })
  @ApiQuery({ name: 'asOf', required: false, schema: { type: 'string', format: 'date' } })
  packageLiability(@CurrentTenant() actor: TenantContext, @Query('asOf') asOf?: string) {
    return this.reports.packageLiability(actor, asOf);
  }

  @Get('exports/revenue.csv')
  @MerchantAccess('owner', 'manager', 'front_desk')
  @Header('Content-Type', 'text/csv; charset=utf-8')
  @ApiProduces('text/csv')
  @ApiOperation({ operationId: 'exportMerchantRevenueCsv', summary: 'CSV of the revenue report' })
  @ApiQuery({ name: 'from', required: true, schema: { type: 'string', format: 'date' } })
  @ApiQuery({ name: 'to', required: true, schema: { type: 'string', format: 'date' } })
  @ApiQuery({ name: 'granularity', required: false, schema: { type: 'string', enum: ['day'] } })
  async exportRevenue(
    @CurrentTenant() actor: TenantContext,
    @Query('from') from: string | undefined,
    @Query('to') to: string | undefined,
    @Query('granularity') granularity: string | undefined,
    @Res() response: Response,
  ): Promise<void> {
    const csv = await this.reports.exportRevenue(actor, from, to, granularity);
    response.setHeader('Content-Type', 'text/csv; charset=utf-8');
    response.status(200).send(csv);
  }
}
