import { Body, Controller, Delete, Get, HttpCode, Inject, Param, Post, Put } from '@nestjs/common';
import { ApiBearerAuth, ApiBody, ApiNoContentResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import { AllowPendingConsent, CurrentUser, Roles, type AuthenticatedUser } from '../../core/kernel/auth/decorators';
import { openApiSchema } from '../../core/kernel/http/openapi-schema';
import { DecisionDto, PinDto, decisionSchema, pinSchema } from './community.dto';
import { CommunityService } from './community.service';

@ApiTags('community')
@ApiBearerAuth()
@AllowPendingConsent()
@Roles('moderator', 'super_admin')
@Controller('v1/community/admin')
export class CommunityAdminController {
  constructor(@Inject(CommunityService) private readonly community: CommunityService) {}

  @Get('moderation-queue')
  @ApiOperation({ operationId: 'listCommunityModerationQueue', summary: 'Pending posts and open reports for moderators.' })
  moderationQueue() {
    return this.community.moderationQueue();
  }

  @Get('spot-check-queue')
  @ApiOperation({ operationId: 'listCommunitySpotCheckQueue', summary: 'Auto-published posts sampled for moderator review.' })
  spotCheckQueue() {
    return this.community.spotCheckQueue();
  }

  @Post('moderation-queue/:postId/decision')
  @HttpCode(200)
  @ApiOperation({ operationId: 'decideCommunityPost', summary: 'Approve, reject, or remove a post.' })
  @ApiBody({ schema: openApiSchema(decisionSchema) })
  decide(@CurrentUser() user: AuthenticatedUser, @Param('postId') postId: string, @Body() body: DecisionDto) {
    return this.community.decide(user, postId, body);
  }

  @Put('pins')
  @ApiOperation({ operationId: 'pinCommunityPost', summary: 'Pin a published post. At most three pins per sport.' })
  @ApiBody({ schema: openApiSchema(pinSchema) })
  pin(@CurrentUser() user: AuthenticatedUser, @Body() body: PinDto) {
    return this.community.pin(user, body);
  }

  @Delete('pins/:sportId/:postId')
  @HttpCode(204)
  @ApiOperation({ operationId: 'unpinCommunityPost', summary: 'Remove a pin.' })
  @ApiNoContentResponse()
  async unpin(
    @CurrentUser() user: AuthenticatedUser,
    @Param('sportId') sportId: string,
    @Param('postId') postId: string,
  ): Promise<void> {
    await this.community.unpin(user, sportId, postId);
  }
}
