import { Body, Controller, Get, HttpCode, Inject, Post, Query, Res, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiBody, ApiHeader, ApiOperation, ApiQuery, ApiTags } from '@nestjs/swagger';
import type { Response } from 'express';
import { createZodDto } from 'nestjs-zod';
import { z } from 'zod';
import { openApiSchema } from '../../core/kernel/http/openapi-schema';
import { CurrentTenant, MerchantAccess, TenantScopedGuard } from '../../core/tenancy/tenancy.guard';
import type { TenantContext } from '../../core/tenancy/tenancy.types';
import { MemberImportService } from './member-import.service';

const importSchema = z
  .object({
    format: z.enum(['xlsx', 'csv']),
    fileBase64: z.base64().min(1).max(960_000),
    dryRun: z.boolean().default(true),
  })
  .strict();

class ImportDto extends createZodDto(importSchema) {}

@ApiTags('member-import')
@ApiBearerAuth()
@ApiHeader({ name: 'X-Tenant-Id', required: true })
@UseGuards(TenantScopedGuard)
@Controller('v1/member-import')
export class MemberImportController {
  constructor(@Inject(MemberImportService) private readonly imports: MemberImportService) {}

  @Get('template')
  @MerchantAccess('owner', 'manager')
  @ApiOperation({ operationId: 'getMemberImportTemplate', summary: 'Download the empty import file' })
  @ApiQuery({ name: 'format', required: false, schema: { type: 'string', enum: ['xlsx', 'csv'] } })
  async template(@CurrentTenant() actor: TenantContext, @Query('format') format: string | undefined, @Res() response: Response): Promise<void> {
    const file = await this.imports.template(actor, format);
    response.setHeader('Content-Type', file.contentType);
    response.setHeader('Content-Disposition', `attachment; filename="${file.filename}"`);
    response.status(200).send(file.body);
  }

  @Post()
  @HttpCode(200)
  @MerchantAccess('owner', 'manager')
  @ApiOperation({ operationId: 'importMembers', summary: 'Check (default) or import members, packages and card balances' })
  @ApiBody({ schema: openApiSchema(importSchema) })
  run(@CurrentTenant() actor: TenantContext, @Body() body: ImportDto) {
    return this.imports.run(actor, body);
  }
}
