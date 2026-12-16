import { Body, Controller, Get, HttpCode, Inject, Param, Post } from '@nestjs/common';
import { ApiBearerAuth, ApiBody, ApiOperation, ApiTags } from '@nestjs/swagger';
import { AllowPendingConsent, CurrentUser, Roles, type AuthenticatedUser } from '../../core/kernel/auth/decorators';
import { ApiException } from '../../core/kernel/http/api.exception';
import { openApiSchema } from '../../core/kernel/http/openapi-schema';
import { HideBodyDto, ModerationDecisionDto, hideBodySchema, moderationDecisionSchema } from './clubs.dto';
import { requireUuid } from './clubs.http';
import { ClubsService } from './clubs.service';

@ApiTags('clubs')
@ApiBearerAuth()
@AllowPendingConsent()
@Roles('super_admin', 'ops')
@Controller('v1/admin/clubs')
export class ClubsAdminController {
  constructor(@Inject(ClubsService) private readonly clubs: ClubsService) {}

  @Get('moderation-queue')
  @Roles('super_admin', 'ops', 'moderator')
  @ApiOperation({ operationId: 'listClubModerationQueue', summary: 'Club and venue text waiting for a moderator' })
  moderationQueue() {
    return this.clubs.moderationQueue();
  }

  @Post('moderation-queue/:type/:id/decision')
  @HttpCode(200)
  @Roles('super_admin', 'ops', 'moderator')
  @ApiOperation({ operationId: 'decideClubText', summary: 'Approve or reject held club or venue text' })
  @ApiBody({ schema: openApiSchema(moderationDecisionSchema) })
  decide(
    @CurrentUser() user: AuthenticatedUser,
    @Param('type') type: string,
    @Param('id') id: string,
    @Body() body: ModerationDecisionDto,
  ) {
    if (type !== 'profile' && type !== 'venue') throw new ApiException(400, 'VALIDATION_FAILED');
    return this.clubs.decideModeration(user.id, type, requireUuid(id), body);
  }

  @Post(':tenantId/hide')
  @HttpCode(200)
  @ApiOperation({ operationId: 'adminHideClub', summary: 'Hide a club with an audited reason' })
  @ApiBody({ schema: openApiSchema(hideBodySchema) })
  hideClub(@CurrentUser() user: AuthenticatedUser, @Param('tenantId') tenantId: string, @Body() body: HideBodyDto) {
    return this.clubs.adminHideClub(user.id, requireUuid(tenantId), body.reason);
  }

  @Post(':tenantId/restore')
  @HttpCode(200)
  @ApiOperation({ operationId: 'adminRestoreClub', summary: 'Lift a platform hide on a club' })
  @ApiBody({ schema: openApiSchema(hideBodySchema) })
  restoreClub(@CurrentUser() user: AuthenticatedUser, @Param('tenantId') tenantId: string, @Body() body: HideBodyDto) {
    return this.clubs.adminRestoreClub(user.id, requireUuid(tenantId), body.reason);
  }

  @Post('venues/:venueId/hide')
  @HttpCode(200)
  @ApiOperation({ operationId: 'adminHideVenue', summary: 'Hide a venue with an audited reason' })
  @ApiBody({ schema: openApiSchema(hideBodySchema) })
  hideVenue(@CurrentUser() user: AuthenticatedUser, @Param('venueId') venueId: string, @Body() body: HideBodyDto) {
    return this.clubs.adminHideVenue(user.id, requireUuid(venueId), body.reason);
  }

  @Post('venues/:venueId/restore')
  @HttpCode(200)
  @ApiOperation({ operationId: 'adminRestoreVenue', summary: 'Lift a platform hide on a venue' })
  @ApiBody({ schema: openApiSchema(hideBodySchema) })
  restoreVenue(@CurrentUser() user: AuthenticatedUser, @Param('venueId') venueId: string, @Body() body: HideBodyDto) {
    return this.clubs.adminRestoreVenue(user.id, requireUuid(venueId), body.reason);
  }
}
