import { Body, Controller, Get, HttpCode, Inject, Param, Post } from '@nestjs/common';
import { ApiBearerAuth, ApiBody, ApiOperation, ApiTags } from '@nestjs/swagger';
import { AllowPendingConsent, CurrentUser, Roles, type AuthenticatedUser } from '../../core/kernel/auth/decorators';
import { openApiSchema } from '../../core/kernel/http/openapi-schema';
import { DecisionDto, decisionSchema } from './reviews.dto';
import { ReviewsService } from './reviews.service';

@ApiTags('reviews')
@ApiBearerAuth()
@AllowPendingConsent()
@Roles('moderator', 'super_admin')
@Controller('v1/reviews/admin')
export class ReviewsAdminController {
  constructor(@Inject(ReviewsService) private readonly reviews: ReviewsService) {}

  @Get('moderation-queue')
  @ApiOperation({ operationId: 'listReviewModerationQueue', summary: 'Reviews waiting for a moderator.' })
  moderationQueue() {
    return this.reviews.moderationQueue();
  }

  @Post('moderation-queue/:reviewId/decision')
  @HttpCode(200)
  @ApiOperation({ operationId: 'decideReview', summary: 'Approve, reject, or remove a review.' })
  @ApiBody({ schema: openApiSchema(decisionSchema) })
  decide(@CurrentUser() user: AuthenticatedUser, @Param('reviewId') reviewId: string, @Body() body: DecisionDto) {
    return this.reviews.decide(user, reviewId, body);
  }
}
