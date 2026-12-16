import { Body, Controller, Get, Headers, HttpCode, Inject, Param, Post, Put, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiBody, ApiHeader, ApiOperation, ApiTags } from '@nestjs/swagger';
import { openApiSchema } from '../../core/kernel/http/openapi-schema';
import { CurrentTenant, MerchantAccess, TenantScopedGuard } from '../../core/tenancy/tenancy.guard';
import type { TenantContext } from '../../core/tenancy/tenancy.types';
import { parseInput, requireUuid } from '../clubs/clubs.http';
import {
  CorrectBodyDto,
  MatchBodyDto,
  PlacementsBodyDto,
  VoidBodyDto,
  correctBodySchema,
  matchBodySchema,
  placementsBodySchema,
  voidBodySchema,
} from './rankings.dto';
import { RankingsService } from './rankings.service';

@ApiTags('rankings')
@ApiBearerAuth()
@UseGuards(TenantScopedGuard)
@Controller('v1/rankings/manage')
export class RankingsManageController {
  constructor(@Inject(RankingsService) private readonly rankings: RankingsService) {}

  @Get('events/:eventId/matches')
  @MerchantAccess('owner', 'manager', 'front_desk', 'coach')
  @ApiOperation({ operationId: 'listEventMatches', summary: 'Matches of one own event, with names and revisions' })
  matches(@CurrentTenant() actor: TenantContext, @Param('eventId') eventId: string) {
    return this.rankings.eventMatches(actor, requireUuid(eventId));
  }

  @Post('matches')
  @MerchantAccess('owner', 'manager', 'coach')
  @ApiHeader({ name: 'Idempotency-Key', required: true })
  @ApiOperation({ operationId: 'recordMatch', summary: 'Record one result of an own rated event' })
  @ApiBody({ schema: openApiSchema(matchBodySchema) })
  record(@CurrentTenant() actor: TenantContext, @Headers('idempotency-key') key: string | undefined, @Body() body: MatchBodyDto) {
    return this.rankings.record(actor, key, parseInput(matchBodySchema, body));
  }

  @Put('matches/:matchId')
  @MerchantAccess('owner', 'manager')
  @ApiOperation({ operationId: 'correctMatch', summary: 'Correct a result; the ratings are replayed' })
  @ApiBody({ schema: openApiSchema(correctBodySchema) })
  correct(@CurrentTenant() actor: TenantContext, @Param('matchId') matchId: string, @Body() body: CorrectBodyDto) {
    return this.rankings.correct(actor, requireUuid(matchId), parseInput(correctBodySchema, body));
  }

  @Post('matches/:matchId/void')
  @HttpCode(200)
  @MerchantAccess('owner', 'manager')
  @ApiOperation({ operationId: 'voidMatch', summary: 'Void a result; the ratings are replayed' })
  @ApiBody({ schema: openApiSchema(voidBodySchema) })
  void(@CurrentTenant() actor: TenantContext, @Param('matchId') matchId: string, @Body() body: VoidBodyDto) {
    return this.rankings.voidMatch(actor, requireUuid(matchId), parseInput(voidBodySchema, body));
  }

  @Put('events/:eventId/divisions/:divisionId/placements')
  @MerchantAccess('owner', 'manager')
  @ApiOperation({ operationId: 'setPlacements', summary: 'Final places of one division, for display' })
  @ApiBody({ schema: openApiSchema(placementsBodySchema) })
  placements(
    @CurrentTenant() actor: TenantContext,
    @Param('eventId') eventId: string,
    @Param('divisionId') divisionId: string,
    @Body() body: PlacementsBodyDto,
  ) {
    return this.rankings.placements(actor, requireUuid(eventId), requireUuid(divisionId), parseInput(placementsBodySchema, body));
  }
}
