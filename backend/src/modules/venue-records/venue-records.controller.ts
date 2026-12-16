import { Body, Controller, Get, HttpCode, Inject, Param, Post, Query, Res, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiBody, ApiHeader, ApiOperation, ApiProduces, ApiQuery, ApiTags } from '@nestjs/swagger';
import type { Response } from 'express';
import { createZodDto } from 'nestjs-zod';
import { z } from 'zod';
import { AllowPendingConsent, Roles } from '../../core/kernel/auth/decorators';
import { openApiSchema } from '../../core/kernel/http/openapi-schema';
import { CurrentTenant, MerchantAccess, TenantScopedGuard } from '../../core/tenancy/tenancy.guard';
import type { TenantContext } from '../../core/tenancy/tenancy.types';
import { PilotDashboardService } from './pilot-dashboard.service';
import { VenueRecordsService } from './venue-records.service';

const revealSchema = z.object({ reason: z.string().trim().min(4).max(200) }).strict();
class ContactRevealDto extends createZodDto(revealSchema) {}

const DATE = { type: 'string', format: 'date' } as const;

@ApiTags('venue-records')
@ApiBearerAuth()
@ApiHeader({ name: 'X-Tenant-Id', required: true })
@UseGuards(TenantScopedGuard)
@Controller('v1/venue-records')
export class VenueRecordsController {
  constructor(
    @Inject(VenueRecordsService) private readonly records: VenueRecordsService,
    @Inject(PilotDashboardService) private readonly dashboards: PilotDashboardService,
  ) {}

  @Get('students')
  @MerchantAccess('owner', 'manager', 'front_desk', 'coach')
  @ApiOperation({ operationId: 'listVenueStudents', summary: 'Students of this venue with masked guardian contact' })
  @ApiQuery({ name: 'q', required: false })
  @ApiQuery({ name: 'offset', required: false, schema: { type: 'integer' } })
  students(@CurrentTenant() actor: TenantContext, @Query('q') q?: string, @Query('offset') offset?: string) {
    return this.records.students(actor, q, offset);
  }

  @Post('students/:memberId/contact-reveal')
  @HttpCode(200)
  @MerchantAccess('owner', 'manager', 'front_desk', 'coach')
  @ApiOperation({ operationId: 'revealStudentContact', summary: 'Show one guardian phone in full; audited' })
  @ApiBody({ schema: openApiSchema(revealSchema) })
  reveal(@CurrentTenant() actor: TenantContext, @Param('memberId') memberId: string, @Body() body: ContactRevealDto) {
    return this.records.revealContact(actor, memberId, body.reason);
  }

  @Get('exports/:kind')
  @MerchantAccess('owner', 'manager', 'front_desk')
  @ApiOperation({ operationId: 'exportVenueRecords', summary: 'Download bookings or lesson deductions as CSV or XLSX' })
  @ApiProduces('text/csv', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')
  @ApiQuery({ name: 'from', required: true, schema: DATE })
  @ApiQuery({ name: 'to', required: true, schema: DATE })
  @ApiQuery({ name: 'format', required: false, schema: { type: 'string', enum: ['csv', 'xlsx'] } })
  async export(
    @CurrentTenant() actor: TenantContext,
    @Param('kind') kind: string,
    @Query('from') from: string | undefined,
    @Query('to') to: string | undefined,
    @Query('format') format: string | undefined,
    @Res() response: Response,
  ): Promise<void> {
    const file = await this.records.export(actor, kind, from, to, format);
    response.setHeader('Content-Type', file.contentType);
    response.setHeader('Content-Disposition', `attachment; filename="${file.filename}"`);
    response.status(200).send(file.body);
  }

  @Get('dashboard')
  @MerchantAccess('owner', 'manager')
  @ApiOperation({ operationId: 'getVenuePilotDashboard', summary: 'Daily operations of this venue' })
  @ApiQuery({ name: 'from', required: true, schema: DATE })
  @ApiQuery({ name: 'to', required: true, schema: DATE })
  dashboard(@CurrentTenant() actor: TenantContext, @Query('from') from?: string, @Query('to') to?: string) {
    return this.dashboards.venue(actor, from, to);
  }
}

@ApiTags('venue-records')
@ApiBearerAuth()
@AllowPendingConsent()
@Roles('super_admin', 'ops')
@Controller('v1/admin')
export class PilotDashboardAdminController {
  constructor(@Inject(PilotDashboardService) private readonly dashboards: PilotDashboardService) {}

  @Get('pilot-dashboard')
  @ApiOperation({ operationId: 'getPlatformPilotDashboard', summary: 'Daily operations for the platform and each venue' })
  @ApiQuery({ name: 'from', required: true, schema: DATE })
  @ApiQuery({ name: 'to', required: true, schema: DATE })
  dashboard(@Query('from') from?: string, @Query('to') to?: string) {
    return this.dashboards.platform(from, to);
  }
}
