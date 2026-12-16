import { Controller, Get, Inject, Param, Query } from '@nestjs/common';
import { ApiOperation, ApiQuery, ApiTags } from '@nestjs/swagger';
import { Public } from '../../core/kernel/auth/decorators';
import { GearRatingsService } from './gear-ratings.service';

@ApiTags('gear-ratings')
@Public()
@Controller('v1/gear-ratings')
export class GearRatingsController {
  constructor(@Inject(GearRatingsService) private readonly ratings: GearRatingsService) {}

  @Get('dimensions')
  @ApiOperation({ summary: 'Radar labels for a sport and category family' })
  @ApiQuery({ name: 'sportId', required: true })
  @ApiQuery({ name: 'family', required: true })
  dimensions(@Query('sportId') sportId?: string, @Query('family') family?: string) {
    return this.ratings.dimensions(sportId, family);
  }

  @Get('products/:productId/radar')
  @ApiOperation({ summary: 'Published radar scores for a catalog product' })
  radar(@Param('productId') productId: string) {
    return this.ratings.radar(productId);
  }
}
