import { Controller, Get, Inject, Query } from '@nestjs/common';
import { ApiOkResponse, ApiOperation, ApiQuery, ApiTags } from '@nestjs/swagger';
import { CurrentUser, OptionalAuth, Public, type AuthenticatedUser } from '../../core/kernel/auth/decorators';
import { openApiSchema } from '../../core/kernel/http/openapi-schema';
import { searchResponseSchema } from './gear-search.policy';
import { GearSearchService } from './gear-search.service';

@ApiTags('gear-search')
@Public()
@OptionalAuth()
@Controller('v1/gear-search')
export class GearSearchController {
  constructor(@Inject(GearSearchService) private readonly searchApi: GearSearchService) {}

  @Get('products')
  @ApiOperation({
    operationId: 'searchGearProducts',
    summary: 'Search published gear. Bearer token is optional and raises the rate limit.',
  })
  @ApiQuery({ name: 'q', required: false })
  @ApiQuery({ name: 'sportId', required: false })
  @ApiQuery({ name: 'categoryCode', required: false })
  @ApiQuery({ name: 'handedness', required: false })
  @ApiQuery({ name: 'minPriceFen', required: false })
  @ApiQuery({ name: 'maxPriceFen', required: false })
  @ApiQuery({ name: 'cursor', required: false })
  @ApiQuery({ name: 'limit', required: false })
  @ApiOkResponse({ schema: openApiSchema(searchResponseSchema) })
  search(
    @CurrentUser() user: AuthenticatedUser | undefined,
    @Query('q') q?: string,
    @Query('sportId') sportId?: string,
    @Query('categoryCode') categoryCode?: string,
    @Query('handedness') handedness?: string,
    @Query('minPriceFen') minPriceFen?: string,
    @Query('maxPriceFen') maxPriceFen?: string,
    @Query('cursor') cursor?: string,
    @Query('limit') limit?: string,
  ) {
    return this.searchApi.search({ q, sportId, categoryCode, handedness, minPriceFen, maxPriceFen, cursor, limit }, user);
  }
}
