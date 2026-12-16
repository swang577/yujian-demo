import { Body, Controller, HttpCode, Inject, Param, Patch, Post } from '@nestjs/common';
import { ApiBearerAuth, ApiBody, ApiOperation, ApiTags } from '@nestjs/swagger';
import { AllowPendingConsent, CurrentUser, Roles, type AuthenticatedUser } from '../../core/kernel/auth/decorators';
import { ApiException } from '../../core/kernel/http/api.exception';
import { openApiSchema } from '../../core/kernel/http/openapi-schema';
import {
  CreateBrandDto,
  CreateCategoryDto,
  CreateProductDto,
  CreateSchemaDto,
  PatchProductBodyDto,
  PatchProductDto,
  PatchSchemaDto,
  createBrandSchema,
  createCategorySchema,
  createProductSchema,
  createSchemaSchema,
  patchProductBodySchema,
  patchProductSchema,
  patchSchemaSchema,
} from './gear-catalog.dto';
import { GearCatalogService } from './gear-catalog.service';

@ApiTags('gear-catalog')
@ApiBearerAuth()
@AllowPendingConsent()
@Roles('super_admin', 'ops')
@Controller('v1/gear-catalog/admin')
export class GearCatalogAdminController {
  constructor(@Inject(GearCatalogService) private readonly gear: GearCatalogService) {}

  @Post('brands')
  @ApiOperation({ summary: 'Create a gear brand' })
  @ApiBody({ schema: openApiSchema(createBrandSchema) })
  createBrand(@CurrentUser() user: AuthenticatedUser, @Body() body: CreateBrandDto) {
    return this.gear.createBrand(user.id, body);
  }

  @Post('categories')
  @ApiOperation({ summary: 'Create a gear category' })
  @ApiBody({ schema: openApiSchema(createCategorySchema) })
  createCategory(@CurrentUser() user: AuthenticatedUser, @Body() body: CreateCategoryDto) {
    return this.gear.createCategory(user.id, body);
  }

  @Post('categories/:categoryId/schemas')
  @ApiOperation({ summary: 'Save a new draft spec schema version' })
  @ApiBody({ schema: openApiSchema(createSchemaSchema) })
  createSchema(@CurrentUser() user: AuthenticatedUser, @Param('categoryId') categoryId: string, @Body() body: CreateSchemaDto) {
    return this.gear.createSchema(user.id, categoryId, body);
  }

  @Patch('categories/:categoryId/schemas')
  @ApiOperation({ summary: 'Update a draft spec schema version' })
  @ApiBody({ schema: openApiSchema(patchSchemaSchema) })
  updateSchema(@CurrentUser() user: AuthenticatedUser, @Param('categoryId') categoryId: string, @Body() body: PatchSchemaDto) {
    return this.gear.updateSchema(user.id, categoryId, body);
  }

  @Post('schemas/:schemaId/publish')
  @HttpCode(200)
  @ApiOperation({ summary: 'Publish a spec schema version' })
  publishSchema(@CurrentUser() user: AuthenticatedUser, @Param('schemaId') schemaId: string) {
    return this.gear.publishSchema(user.id, schemaId);
  }

  @Post('products')
  @ApiOperation({ summary: 'Create a draft gear product' })
  @ApiBody({ schema: openApiSchema(createProductSchema) })
  createProduct(@CurrentUser() user: AuthenticatedUser, @Body() body: CreateProductDto) {
    return this.gear.createProduct(user.id, body);
  }

  @Patch('products')
  @ApiOperation({ summary: 'Update a gear product' })
  @ApiBody({ schema: openApiSchema(patchProductBodySchema) })
  patchProduct(@CurrentUser() user: AuthenticatedUser, @Body() body: PatchProductBodyDto) {
    if (!body.id) throw new ApiException(400, 'VALIDATION_FAILED');
    const { id, ...patch } = body;
    return this.gear.updateProduct(user.id, id, patch);
  }

  @Patch('products/:productId')
  @ApiOperation({ summary: 'Update a gear product by id' })
  @ApiBody({ schema: openApiSchema(patchProductSchema) })
  patchProductById(@CurrentUser() user: AuthenticatedUser, @Param('productId') productId: string, @Body() body: PatchProductDto) {
    return this.gear.updateProduct(user.id, productId, body);
  }

  @Post('products/:productId/publish')
  @HttpCode(200)
  @ApiOperation({ summary: 'Publish a gear product' })
  publishProduct(@CurrentUser() user: AuthenticatedUser, @Param('productId') productId: string) {
    return this.gear.publishProduct(user.id, productId);
  }

  @Post('import/demo')
  @HttpCode(200)
  @ApiOperation({ summary: 'Idempotently import demo gear seeds in local or sandbox' })
  importDemo(@CurrentUser() user: AuthenticatedUser) {
    return this.gear.importDemo(user.id);
  }
}
