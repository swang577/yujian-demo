import { Controller, Get, Inject, Param, Query } from '@nestjs/common';
import { ApiOperation, ApiQuery, ApiTags } from '@nestjs/swagger';
import { Public } from '../../core/kernel/auth/decorators';
import { filtersQuerySchema, listQuerySchema } from './clubs.dto';
import { parseInput, requireUuid } from './clubs.http';
import { CLUB_SPORTS } from './clubs.policy';
import { ClubsService } from './clubs.service';

const SPORT_QUERY = { name: 'sport', required: false, enum: [...CLUB_SPORTS] };

@ApiTags('clubs')
@Controller('v1/clubs')
export class ClubsController {
  constructor(@Inject(ClubsService) private readonly clubs: ClubsService) {}

  @Public()
  @Get()
  @ApiOperation({ operationId: 'listClubs', summary: 'List published clubs, filtering venues by sport, city, district and text' })
  @ApiQuery(SPORT_QUERY)
  @ApiQuery({ name: 'cityCode', required: false })
  @ApiQuery({ name: 'districtCode', required: false })
  @ApiQuery({ name: 'q', required: false })
  @ApiQuery({ name: 'cursor', required: false })
  @ApiQuery({ name: 'limit', required: false })
  list(@Query() query: Record<string, unknown>) {
    return this.clubs.list(parseInput(listQuerySchema, query));
  }

  @Public()
  @Get('filters')
  @ApiOperation({ operationId: 'getClubFilters', summary: 'Cities and districts that have published venues' })
  @ApiQuery(SPORT_QUERY)
  filters(@Query() query: Record<string, unknown>) {
    return this.clubs.filters(parseInput(filtersQuerySchema, query).sport);
  }

  @Public()
  @Get('venues/:venueId')
  @ApiOperation({ operationId: 'getClubVenue', summary: 'Read one published venue' })
  venue(@Param('venueId') venueId: string) {
    return this.clubs.getVenue(requireUuid(venueId));
  }

  // Registered after the static segments above, and after `me` in the merchant controller.
  @Public()
  @Get(':tenantId')
  @ApiOperation({ operationId: 'getClub', summary: 'Read one published club and its venues' })
  club(@Param('tenantId') tenantId: string) {
    return this.clubs.getClub(requireUuid(tenantId));
  }
}
