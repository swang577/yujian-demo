import { Body, Controller, Get, Inject, Param, Put, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiBody, ApiOperation, ApiQuery, ApiTags } from '@nestjs/swagger';
import { CurrentUser, Public, type AuthenticatedUser } from '../../core/kernel/auth/decorators';
import { openApiSchema } from '../../core/kernel/http/openapi-schema';
import { parseInput, requireUuid } from '../clubs/clubs.http';
import { RankingsBoards } from './rankings.boards';
import { ListingBodyDto, boardQuerySchema, listingBodySchema } from './rankings.dto';
import { AGE_GROUPS } from './rankings.policy';

@ApiTags('rankings')
@Controller('v1/rankings')
export class RankingsController {
  constructor(@Inject(RankingsBoards) private readonly boards: RankingsBoards) {}

  @Public()
  @Get()
  @ApiOperation({ operationId: 'getRankingBoard', summary: 'One board; minors are anonymous unless their guardian opted in' })
  @ApiQuery({ name: 'sport', required: true, enum: ['badminton', 'fencing'] })
  @ApiQuery({ name: 'discipline', required: true, enum: ['singles', 'doubles'] })
  @ApiQuery({ name: 'cityCode', required: false })
  @ApiQuery({ name: 'clubId', required: false })
  @ApiQuery({ name: 'ageGroup', required: false, enum: [...AGE_GROUPS] })
  @ApiQuery({ name: 'cursor', required: false })
  @ApiQuery({ name: 'limit', required: false })
  board(@Query() query: Record<string, unknown>) {
    return this.boards.board(parseInput(boardQuerySchema, query));
  }

  @Public()
  @Get('events/:eventId/results')
  @ApiOperation({ operationId: 'getEventResults', summary: 'Matches and places of one public event' })
  results(@Param('eventId') eventId: string) {
    return this.boards.eventResults(requireUuid(eventId));
  }

  @ApiBearerAuth()
  @Get('members/:memberId')
  @ApiOperation({ operationId: 'getMemberRatings', summary: 'Ratings and history, for the guardian or the adult themselves' })
  member(@CurrentUser() user: AuthenticatedUser, @Param('memberId') memberId: string) {
    return this.boards.member(user.id, requireUuid(memberId));
  }

  @ApiBearerAuth()
  @Put('members/:memberId/listing')
  @ApiOperation({ operationId: 'setRankingListing', summary: 'Choose how a member appears publicly' })
  @ApiBody({ schema: openApiSchema(listingBodySchema) })
  listing(@CurrentUser() user: AuthenticatedUser, @Param('memberId') memberId: string, @Body() body: ListingBodyDto) {
    return this.boards.setListing(user.id, requireUuid(memberId), parseInput(listingBodySchema, body).mode);
  }
}
