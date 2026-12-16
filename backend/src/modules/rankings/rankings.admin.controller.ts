import { Body, Controller, Get, HttpCode, Inject, Param, Post, Put, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiBody, ApiOperation, ApiQuery, ApiTags } from '@nestjs/swagger';
import { AllowPendingConsent, CurrentUser, Roles, type AuthenticatedUser } from '../../core/kernel/auth/decorators';
import { openApiSchema } from '../../core/kernel/http/openapi-schema';
import { parseInput, requireUuid } from '../clubs/clubs.http';
import {
  CorrectBodyDto,
  ReplayBodyDto,
  VoidBodyDto,
  adminMatchQuerySchema,
  correctBodySchema,
  replayBodySchema,
  voidBodySchema,
} from './rankings.dto';
import { RankingsService } from './rankings.service';

@ApiTags('rankings')
@ApiBearerAuth()
@AllowPendingConsent()
@Roles('super_admin', 'ops')
@Controller('v1/admin/rankings')
export class RankingsAdminController {
  constructor(@Inject(RankingsService) private readonly rankings: RankingsService) {}

  @Get('matches')
  @ApiOperation({ operationId: 'adminListMatches', summary: 'Recorded matches of every club, newest first' })
  @ApiQuery({ name: 'eventId', required: false })
  @ApiQuery({ name: 'limit', required: false })
  @ApiQuery({ name: 'offset', required: false })
  list(@Query() query: Record<string, unknown>) {
    return this.rankings.adminList(parseInput(adminMatchQuerySchema, query));
  }

  @Put('matches/:matchId')
  @ApiOperation({ operationId: 'adminCorrectMatch', summary: 'Correct a result of any age' })
  @ApiBody({ schema: openApiSchema(correctBodySchema) })
  correct(@CurrentUser() user: AuthenticatedUser, @Param('matchId') matchId: string, @Body() body: CorrectBodyDto) {
    return this.rankings.adminCorrect(user.id, requireUuid(matchId), parseInput(correctBodySchema, body));
  }

  @Post('matches/:matchId/void')
  @HttpCode(200)
  @ApiOperation({ operationId: 'adminVoidMatch', summary: 'Void a result of any age' })
  @ApiBody({ schema: openApiSchema(voidBodySchema) })
  void(@CurrentUser() user: AuthenticatedUser, @Param('matchId') matchId: string, @Body() body: VoidBodyDto) {
    return this.rankings.adminVoid(user.id, requireUuid(matchId), parseInput(voidBodySchema, body));
  }

  @Post('replay')
  @HttpCode(200)
  @ApiOperation({ operationId: 'adminReplayRatings', summary: 'Rebuild the ratings of one sport and discipline' })
  @ApiBody({ schema: openApiSchema(replayBodySchema) })
  replay(@CurrentUser() user: AuthenticatedUser, @Body() body: ReplayBodyDto) {
    return this.rankings.adminReplay(user.id, parseInput(replayBodySchema, body));
  }
}
