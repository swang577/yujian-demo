import { Body, Controller, Inject, Param, Post, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiBody, ApiHeader, ApiOperation, ApiTags } from '@nestjs/swagger';
import { z } from 'zod';
import { ApiException } from '../../core/kernel/http/api.exception';
import { openApiSchema } from '../../core/kernel/http/openapi-schema';
import { CurrentTenant, MerchantAccess, TenantScopedGuard } from '../../core/tenancy/tenancy.guard';
import type { TenantContext } from '../../core/tenancy/tenancy.types';
import { AdjustmentDto, CreateProductDto, adjustmentSchema, createProductSchema } from './packages.dto';
import { PackagesService } from './packages.service';

@ApiTags('packages')
@ApiBearerAuth()
@ApiHeader({ name: 'X-Tenant-Id', required: true })
@UseGuards(TenantScopedGuard)
@Controller('v1/packages')
export class PackagesMerchantController {
  constructor(@Inject(PackagesService) private readonly packages: PackagesService) {}

  @Post('products')
  @MerchantAccess('owner', 'manager')
  @ApiOperation({ operationId: 'createPackageProduct', summary: 'Create a class package product' })
  @ApiBody({ schema: openApiSchema(createProductSchema) })
  create(@CurrentTenant() actor: TenantContext, @Body() body: CreateProductDto) {
    return this.packages.createProduct(actor, body);
  }

  @Post('member-packages/:id/adjustments')
  @MerchantAccess('owner', 'manager')
  @ApiOperation({ operationId: 'adjustMemberPackage', summary: 'Adjust a member package balance with a reason' })
  @ApiBody({ schema: openApiSchema(adjustmentSchema) })
  adjust(@CurrentTenant() actor: TenantContext, @Param('id') id: string, @Body() body: AdjustmentDto) {
    if (!z.uuid().safeParse(id).success) throw new ApiException(400, 'VALIDATION_FAILED');
    return this.packages.adjust(actor, id, body);
  }
}
