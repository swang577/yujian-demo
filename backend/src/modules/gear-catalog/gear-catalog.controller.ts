import { Controller, Get, Inject, Param, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiQuery, ApiTags } from '@nestjs/swagger';
import { GearCatalogService } from './gear-catalog.service';

@ApiTags('gear-catalog')
@ApiBearerAuth()
@Controller('v1/gear-catalog')
export class GearCatalogController {
  constructor(@Inject(GearCatalogService) private readonly gear: GearCatalogService) {}

  @Get('products')
  @ApiOperation({ summary: 'List published gear products' })
  @ApiQuery({ name: 'sportId', required: false })
  @ApiQuery({ name: 'categoryCode', required: false })
  @ApiQuery({ name: 'brandSlug', required: false })
  @ApiQuery({ name: 'cursor', required: false })
  @ApiQuery({ name: 'limit', required: false })
  listProducts(
    @Query('sportId') sportId?: string,
    @Query('categoryCode') categoryCode?: string,
    @Query('brandSlug') brandSlug?: string,
    @Query('cursor') cursor?: string,
    @Query('limit') limit?: string,
  ) {
    return this.gear.listProducts({ sportId, categoryCode, brandSlug, cursor, limit });
  }

  @Get('products/:productId')
  @ApiOperation({ summary: 'Published gear product detail' })
  getProduct(@Param('productId') productId: string) {
    return this.gear.getProduct(productId);
  }

  @Get('categories')
  @ApiOperation({ summary: 'Gear categories for a sport, with the latest published spec schema' })
  @ApiQuery({ name: 'sportId', required: true })
  listCategories(@Query('sportId') sportId?: string) {
    return this.gear.listCategories(sportId);
  }

  @Get('brands')
  @ApiOperation({ summary: 'Gear brands' })
  listBrands() {
    return this.gear.listBrands();
  }
}
