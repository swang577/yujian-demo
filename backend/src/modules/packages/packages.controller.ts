import { Body, Controller, Get, Headers, Inject, Param, Post } from '@nestjs/common';
import { ApiBearerAuth, ApiBody, ApiHeader, ApiOperation, ApiTags } from '@nestjs/swagger';
import { z } from 'zod';
import { CurrentUser, Public, type AuthenticatedUser } from '../../core/kernel/auth/decorators';
import { ApiException } from '../../core/kernel/http/api.exception';
import { openApiSchema } from '../../core/kernel/http/openapi-schema';
import { PurchaseQuoteDto, purchaseQuoteSchema } from './packages.dto';
import { PackagesService } from './packages.service';

@ApiTags('packages')
@Controller('v1/packages')
export class PackagesController {
  constructor(@Inject(PackagesService) private readonly packages: PackagesService) {}

  @Public()
  @Get('tenants/:tenantId/products')
  @ApiOperation({ operationId: 'listPackageProducts', summary: 'List active class package products for a verified tenant' })
  listProducts(@Param('tenantId') tenantId: string) {
    return this.packages.listProducts(tenantId);
  }

  @ApiBearerAuth()
  @Post('purchase-quote')
  @ApiOperation({ operationId: 'createPackagePurchaseQuote', summary: 'Quote a package purchase for a member' })
  @ApiBody({ schema: openApiSchema(purchaseQuoteSchema) })
  quote(@CurrentUser() user: AuthenticatedUser, @Body() body: PurchaseQuoteDto) {
    return this.packages.createQuote(user.id, body);
  }

  @ApiBearerAuth()
  @Get('members/:memberId/balances')
  @ApiOperation({ operationId: 'listMemberPackageBalances', summary: 'List package balances for a guardian or merchant staff' })
  @ApiHeader({ name: 'X-Tenant-Id', required: false })
  balances(@CurrentUser() user: AuthenticatedUser, @Param('memberId') memberId: string, @Headers('x-tenant-id') tenantId?: string) {
    if (!z.uuid().safeParse(memberId).success) throw new ApiException(400, 'VALIDATION_FAILED');
    return this.packages.listBalances(user.id, memberId, tenantId);
  }
}
